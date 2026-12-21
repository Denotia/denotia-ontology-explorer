import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  createBuiltinConceptNodes,
  OSSIE_BUILTIN_NAMES,
  OSSIE_BUILTIN_VALUE_TYPES
} from "./builtins.js";
import { detectDocumentKind } from "./detect.js";
import { analyzeOssieSql, extractOntologyPaths } from "./expressionAnalysis.js";
import { annotateLineageCycles } from "./lineageAnalysis.js";
import { parseWorkspaceDocument, type ParsedSourceDocument } from "./parser.js";
import { getOfflineSchemaRegistry } from "./schemaRegistry.js";
import { retainSourceEvidence } from "./source-evidence.js";
import type {
  CanonicalDocument,
  CanonicalEdge,
  CanonicalGraph,
  CanonicalNode,
  Diagnostic,
  RoleBinding,
  SourceLocation,
  WorkspaceFileInput
} from "./types.js";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const sha256AndByteLength = (text: string): { sha256: string; byteLength: number } => {
  const bytes = utf8ToBytes(text);
  return {
    sha256: bytesToHex(sha256(bytes)),
    byteLength: bytes.byteLength
  };
};

function normalizePosixPath(input: string): string {
  return input.replaceAll("\\", "/").replace(/^\.\//, "");
}

function resolveRelativePath(baseFilePosix: string, relIri: string): string {
  const dirParts = normalizePosixPath(baseFilePosix).split("/").slice(0, -1);
  for (const part of normalizePosixPath(relIri).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") dirParts.pop();
    else dirParts.push(part);
  }
  return dirParts.join("/");
}

function expandQNameOrIri(
  rawIri: string,
  prefixes: Record<string, string>
): { raw: string; expanded: string | null; prefix: string | null; valid: boolean } {
  if (/^(?:https?|urn|mailto|file):/i.test(rawIri)) {
    return { raw: rawIri, expanded: rawIri, prefix: null, valid: true };
  }
  const colonIdx = rawIri.indexOf(":");
  if (colonIdx > 0) {
    const prefix = rawIri.slice(0, colonIdx);
    const local = rawIri.slice(colonIdx + 1);
    const base = prefixes[prefix];
    if (base) {
      return { raw: rawIri, expanded: `${base}${local}`, prefix, valid: true };
    }
    return { raw: rawIri, expanded: null, prefix, valid: false };
  }
  return { raw: rawIri, expanded: null, prefix: null, valid: false };
}

function extractPlaceholders(verbalization: string): { concept: string; roleName: string | null }[] {
  const out: { concept: string; roleName: string | null }[] = [];
  for (const match of verbalization.matchAll(/\{([^{}]+)\}/g)) {
    const body = match[1]?.trim() ?? "";
    if (!body) continue;
    const colonIdx = body.indexOf(":");
    if (colonIdx > 0) {
      out.push({
        concept: body.slice(0, colonIdx).trim(),
        roleName: body.slice(colonIdx + 1).trim()
      });
    } else {
      out.push({ concept: body, roleName: null });
    }
  }
  return out;
}

export interface BuildCanonicalGraphOptions {
  workspaceId?: string;
  includeExactText?: boolean;
  retainParsedDocument?: (doc: ParsedSourceDocument) => void;
}

export function orderedDocumentInputs(rawFiles: readonly WorkspaceFileInput[]) {
  return [...rawFiles]
    .map((f) => ({
      ...f,
      relativePath: normalizePosixPath(f.relativePath)
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    .map((file, i) => ({...file, documentId:`doc:${i + 1}:${file.relativePath}`}));
}

export function buildCanonicalGraph(rawFiles: readonly WorkspaceFileInput[], options: BuildCanonicalGraphOptions = {}): CanonicalGraph {
  const docs = orderedDocumentInputs(rawFiles).map(f => parseWorkspaceDocument(f.documentId,f.relativePath,f.name,f.text));
  return canonicalizeParsedDocuments(docs,options);
}

export function canonicalizeParsedDocuments(sources:readonly ParsedSourceDocument[], options:BuildCanonicalGraphOptions = {}): CanonicalGraph {
  const registry = getOfflineSchemaRegistry();
  const documents: CanonicalDocument[] = [];
  const diagnostics: Diagnostic[] = [];
  const nodes: CanonicalNode[] = createBuiltinConceptNodes();
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const nodesByQualifiedName = new Map<string, CanonicalNode[]>();
  for (const node of nodes) {
    if (!node.qualifiedName) continue;
    const matches = nodesByQualifiedName.get(node.qualifiedName) ?? [];
    matches.push(node);
    nodesByQualifiedName.set(node.qualifiedName, matches);
  }
  const addNode = (node: CanonicalNode): void => {
    nodes.push(node);
    nodeById.set(node.id, node);
    if (node.qualifiedName) {
      const matches = nodesByQualifiedName.get(node.qualifiedName) ?? [];
      matches.push(node);
      nodesByQualifiedName.set(node.qualifiedName, matches);
    }
  };
  const edges: CanonicalEdge[] = [];
  const ossieVersions = new Set<string>();

  const parsedDocs: {
    parsed: ParsedSourceDocument;
    docMeta: CanonicalDocument;
  }[] = [];

  sources.forEach((parsed) => {
    const docId = parsed.documentId;
    diagnostics.push(...parsed.diagnostics);

    const hasFatal = parsed.diagnostics.some((d) => d.severity === "fatal");
    const detected = hasFatal
      ? { kind: "unknown_document" as const, schemaVersion: null }
      : detectDocumentKind(parsed.value, parsed.relativePath);

    if (
      detected.schemaVersion &&
      (detected.kind === "ossie_ontology" ||
        detected.kind === "ossie_semantic_model" ||
        detected.kind === "ossie_mapping")
    ) {
      ossieVersions.add(detected.schemaVersion);
    }

    if (!hasFatal) {
      diagnostics.push(
        ...registry.validateDocument(parsed, detected.kind, detected.schemaVersion)
      );
    }

    const prefixes: Record<string, string> = {};
    if (isRecord(parsed.value) && isRecord(parsed.value["prefixes"])) {
      for (const [k, v] of Object.entries(parsed.value["prefixes"])) {
        if (typeof v === "string") prefixes[k] = v;
      }
    }

    const digest = sha256AndByteLength(parsed.text);
    const docMeta: CanonicalDocument = {
      id: docId,
      name: parsed.name,
      relativePath: parsed.relativePath,
      mediaType: parsed.mediaType,
      detectedKind: detected.kind,
      schemaVersion: detected.schemaVersion,
      sha256: digest.sha256,
      byteLength: digest.byteLength,
      ...(options.includeExactText ? { exactText: parsed.text } : {}),
      ...(Object.keys(prefixes).length > 0 ? { prefixes } : {})
    };
    documents.push(docMeta);
    parsedDocs.push({ parsed, docMeta });
    options.retainParsedDocument?.(parsed);
  });

  // 1. Register companion `model.yaml` domains if present
  const domainByOntologyRelPath = new Map<string, { domainNodeId: string; domainKey: string; dependsOn: string[] }>();
  const handleCompanionModelRegistryDocuments = (): void => {
    for (const { parsed, docMeta } of parsedDocs) {
      if (docMeta.detectedKind !== "companion_model_registry" || !isRecord(parsed.value)) continue;
      const modelObj = parsed.value["model"];
      if (!isRecord(modelObj) || !Array.isArray(modelObj["domains"])) continue;
      const basePath = docMeta.relativePath;
      const present = new Set(documents.map(d => d.relativePath));
      const checkFile = (name: unknown, pointer: string) => {
        if (typeof name !== "string" || present.has(resolveRelativePath(basePath, name))) return;
        diagnostics.push({severity:"warning", stage:"companion", ruleId:"CMP_UNRESOLVED_TARGET",
          message:`Registry file "${name}" is not present in the imported workspace.`,
          remediation:"Import the referenced file with its relative directory structure intact.", location:parsed.locatePointer(pointer)});
      };
      for (const key of ["business_vocabularies","external_standards","glossary"]) checkFile(modelObj[key], `/model/${key}`);
      for (const key of ["profiles","business_rules","reference_data","derivations"]) {
        const entries = modelObj[key];
        if (Array.isArray(entries)) entries.forEach((v, i) => {if (isRecord(v)) checkFile(v["file"], `/model/${key}/${i}/file`);});
      }
      const domainRecords = new Map<string, {index:number; deps:string[]}>();
      modelObj["domains"].forEach((dom, idx) => {
        if (!isRecord(dom) || typeof dom["id"] !== "string" || typeof dom["ontology"] !== "string") {
          return;
        }
        const domId = `domain:${dom["id"]}`;
        const ontRel = resolveRelativePath(basePath, dom["ontology"]);
        checkFile(dom["ontology"], `/model/domains/${idx}/ontology`);
        const deps = Array.isArray(dom["depends_on"])
          ? dom["depends_on"].filter((x): x is string => typeof x === "string")
          : [];
        domainByOntologyRelPath.set(ontRel, {
          domainNodeId: domId,
          domainKey: dom["id"],
          dependsOn: deps
        });
        domainRecords.set(dom["id"], {index:idx, deps});
        addNode({
          id: domId,
          kind: "domain",
          layer: "companion",
          domainId: domId,
          qualifiedName: typeof dom["namespace"] === "string" ? dom["namespace"] : dom["id"],
          localName: dom["id"],
          label: dom["id"],
          definition: null,
          attributes: {
            namespace: dom["namespace"] ?? null,
            ontologyPath: ontRel,
            dependsOn: deps
          },
          provenance: parsed.locatePointer(`/model/domains/${idx}`)
        });
      });
      const done = new Set<string>(), active = new Set<string>();
      function visit(id:string): void {
        const info = domainRecords.get(id);
        if (!info || done.has(id)) return;
        active.add(id);
        info.deps.forEach((dep, i) => {
          if (!domainRecords.has(dep) || active.has(dep)) {
            diagnostics.push({severity:"error", stage:"companion", ruleId:"CMP_DOMAIN_DEP_VIOLATION",
              message:active.has(dep) ? `Cyclic domain dependency: ${id} → ${dep}.` : `Domain "${dep}" is not registered.`,
              remediation:"Declare every required domain and keep depends_on acyclic.", location:parsed.locatePointer(`/model/domains/${info.index}/depends_on/${i}`)});
          } else visit(dep);
        });
        active.delete(id);
        done.add(id);
      }
      for (const id of domainRecords.keys()) visit(id);
    }
  };
  handleCompanionModelRegistryDocuments();

  for (const info of domainByOntologyRelPath.values()) {
    for (const dep of info.dependsOn) {
      const targetId = `domain:${dep}`;
      const srcNode = nodeById.get(info.domainNodeId);
      if (srcNode && nodeById.has(targetId)) {
        edges.push({
          id: `edge:${info.domainNodeId}->DOMAIN_DEPENDS_ON->${targetId}`,
          type: "DOMAIN_DEPENDS_ON",
          layer: "companion",
          origin: "declared",
          source: info.domainNodeId,
          target: targetId,
          label: "depends_on",
          provenance: srcNode.provenance
        });
      }
    }
  }

  const hasGovernedRegistry = domainByOntologyRelPath.size > 0;

  // Lookup maps for cross-document resolution
  const conceptNodeById = new Map<string, CanonicalNode>();
  for (const b of nodes) {
    if (b.kind === "concept") conceptNodeById.set(b.id, b);
  }
  const conceptAliasMap = new Map<string, string>(); // raw name or ontology::name -> canonical concept node ID
  for (const name of OSSIE_BUILTIN_NAMES) {
    conceptAliasMap.set(name, `builtin:${name}`);
  }

  const ontologyMetaByName = new Map<string, { id: string; relPath: string; prefixes: Record<string, string> }>();
  const ontologyMetaByPath = new Map<string, { id: string; name: string }>();

  interface PendingConceptRecord {
    conceptNode: CanonicalNode;
    rawComp: Record<string, unknown>;
    compIdx: number;
    ontologyName: string;
    prefixes: Record<string, string>;
    parsed: ParsedSourceDocument;
    domainKey: string | null;
    domainAllowedDeps: Set<string> | null;
  }
  const pendingConcepts: PendingConceptRecord[] = [];

  // Helper to ingest a Semantic Model object (standalone or embedded)
  const semanticModelByName = new Map<
    string,
    {
      modelNodeId: string;
      relPath: string;
      datasetFields: Map<string, Set<string>>;
      fieldNodeIds: Map<string, string>;
      metricNodeIds: Map<string, string>;
    }
  >();
  const semanticModelByPath = new Map<string, string>();

  const ingestSemanticModelObject = (
    smObj: Record<string, unknown>,
    parsed: ParsedSourceDocument,
    pointerPrefix: string
  ): void => {
    const smName = typeof smObj["name"] === "string" ? smObj["name"] : parsed.name;
    const smNodeId = `smodel:${smName}`;
    const smLoc = parsed.locatePointer(pointerPrefix || "/");
    addNode({
      id: smNodeId,
      kind: "semantic_model",
      layer: "logical",
      qualifiedName: smName,
      localName: smName,
      label: smName,
      definition: typeof smObj["description"] === "string" ? smObj["description"] : null,
      nonportableExtensions: Array.isArray(smObj["nonportable_extensions"])
        ? (smObj["nonportable_extensions"].filter(isRecord) as Record<string, unknown>[])
        : [],
      provenance: smLoc
    });

    const datasetFields = new Map<string, Set<string>>();
    const datasetIds = new Map<string, string>();
    const fieldNodeIds = new Map<string, string>();
    const metricNodeIds = new Map<string, string>();
    const pendingSqlExpressions: {
      nodeId: string;
      expression: string;
      analysis: ReturnType<typeof analyzeOssieSql>;
      location: SourceLocation;
      ownerLabel: string;
    }[] = [];
    const datasetsArr = Array.isArray(smObj["datasets"]) ? smObj["datasets"] : [];
    const seenDatasetNames = new Set<string>();

    datasetsArr.forEach((ds, dsIdx) => {
      if (!isRecord(ds) || typeof ds["name"] !== "string") return;
      const dsName = ds["name"];
      const dsLoc = parsed.locatePointer(`${pointerPrefix}/datasets/${dsIdx}`);
      if (seenDatasetNames.has(dsName)) {
        diagnostics.push({
          severity: "error",
          stage: "semantic",
          ruleId: "SM_DUPLICATE_NAME",
          message: `Duplicate dataset name "${dsName}" in semantic model "${smName}".`,
          remediation: "Give each dataset a unique name within the semantic model.",
          location: dsLoc
        });
      }
      seenDatasetNames.add(dsName);

      const dsId = `dataset:${smName}::${dsName}`;
      datasetIds.set(dsName, dsId);
      const sourceTable = typeof ds["source"] === "string" ? ds["source"] : null;
      const physId = sourceTable ? `phys:${sourceTable}` : null;

      addNode({
        id: dsId,
        kind: "dataset",
        layer: "logical",
        qualifiedName: `${smName}.${dsName}`,
        localName: dsName,
        label: dsName,
        definition: typeof ds["description"] === "string" ? ds["description"] : null,
        attributes: {
          source: sourceTable,
          primaryKey: Array.isArray(ds["primary_key"]) ? ds["primary_key"] : [],
          uniqueKeys: Array.isArray(ds["unique_keys"]) ? ds["unique_keys"] : [],
          grain: { scope: "dataset", datasetId: dsId, datasetName: dsName }
        },
        nonportableExtensions: Array.isArray(ds["nonportable_extensions"])
          ? (ds["nonportable_extensions"].filter(isRecord) as Record<string, unknown>[])
          : [],
        provenance: dsLoc
      });

      if (physId && sourceTable && !nodeById.has(physId)) {
        addNode({
          id: physId,
          kind: "physical_relation",
          layer: "physical",
          qualifiedName: sourceTable,
          localName: sourceTable,
          label: sourceTable,
          definition: null,
          provenance: parsed.locatePointer(`${pointerPrefix}/datasets/${dsIdx}/source`)
        });
      }
      if (physId) {
        edges.push({
          id: `edge:${dsId}->BACKED_BY_PHYSICAL->${physId}`,
          type: "BACKED_BY_PHYSICAL",
          layer: "physical",
          origin: "declared",
          source: dsId,
          target: physId,
          label: "source",
          metadata: { source: sourceTable },
          provenance: parsed.locatePointer(`${pointerPrefix}/datasets/${dsIdx}/source`)
        });
      }

      const fieldSet = new Set<string>();
      const sharedNamespace = new Set<string>();
      const fieldsArr = Array.isArray(ds["fields"]) ? ds["fields"] : [];
      fieldsArr.forEach((fld, fIdx) => {
        if (!isRecord(fld) || typeof fld["name"] !== "string") return;
        const fName = fld["name"];
        const fLoc = parsed.locatePointer(`${pointerPrefix}/datasets/${dsIdx}/fields/${fIdx}`);
        if (sharedNamespace.has(fName)) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "SM_DUPLICATE_NAME",
            message: `Duplicate field/metric name "${fName}" in dataset "${dsName}".`,
            remediation: "Fields and dataset-scoped metrics share one namespace and must be unique.",
            location: fLoc
          });
        }
        sharedNamespace.add(fName);
        fieldSet.add(fName);

        const fldId = `field:${smName}::${dsName}.${fName}`;
        fieldNodeIds.set(`${dsName}.${fName}`, fldId);
        const exprObj = isRecord(fld["expression"]) ? fld["expression"] : {};
        const sql = typeof exprObj["sql"] === "string" ? exprObj["sql"] : null;
        const analysis = sql === null ? null : analyzeOssieSql(sql);
        const hasSql = sql !== null;
        if (!hasSql) {
          diagnostics.push({
            severity: "info",
            stage: "semantic",
            ruleId: "SM_OPAQUE_EXPRESSION",
            message: `Field "${dsName}.${fName}" has no portable OSSIE_SQL_2026 sql expression; marked as Opaque Expression.`,
            remediation: "Provide expression.sql in OSSIE_SQL_2026 when portable evaluation is desired.",
            location: fLoc
          });
        } else if (analysis?.parseStatus === "opaque") {
          diagnostics.push({
            severity: "info",
            stage: "semantic",
            ruleId: "SM_OPAQUE_EXPRESSION",
            message: `Field "${dsName}.${fName}" has an opaque OSSIE_SQL_2026 expression: ${analysis.opaqueReason ?? "references could not be verified"}.`,
            remediation:
              "Use the supported OSSIE_SQL_2026 expression subset or retain the expression as opaque without lineage edges.",
            location: fLoc
          });
        }
        const datatype = fld["datatype"] ?? null;
        const dimension = isRecord(fld["dimension"]) ? fld["dimension"] : {};
        const declaredIsTime =
          typeof dimension["is_time"] === "boolean" ? dimension["is_time"] : null;
        const effectiveIsTime =
          declaredIsTime ??
          (datatype === "Date" ||
            datatype === "Time" ||
            datatype === "DateTime" ||
            datatype === "DateTimeTz");

        addNode({
          id: fldId,
          kind: "field",
          layer: "logical",
          qualifiedName: `${dsName}.${fName}`,
          localName: fName,
          label: typeof fld["display_name"] === "string" ? fld["display_name"] : fName,
          definition: typeof fld["description"] === "string" ? fld["description"] : null,
          attributes: {
            displayName: typeof fld["display_name"] === "string" ? fld["display_name"] : fName,
            fieldLabel: typeof fld["label"] === "string" ? fld["label"] : null,
            datasetName: dsName,
            datatype,
            expression: exprObj,
            parseStatus: analysis?.parseStatus ?? "opaque",
            opaqueReason:
              analysis?.parseStatus === "opaque"
                ? analysis.opaqueReason
                : hasSql
                  ? null
                  : "No portable expression.sql declared",
            dimension: { declaredIsTime, effectiveIsTime },
            extendedMetadata: isRecord(fld["extended_metadata"])
              ? fld["extended_metadata"]
              : {},
            aiContext: isRecord(fld["ai_context"]) ? fld["ai_context"] : null,
            nonportableExtensions: Array.isArray(fld["nonportable_extensions"])
              ? fld["nonportable_extensions"]
              : []
          },
          provenance: fLoc
        });
        if (sql !== null && analysis) {
          pendingSqlExpressions.push({
            nodeId: fldId,
            expression: sql,
            analysis,
            location: fLoc,
            ownerLabel: `Field "${dsName}.${fName}"`
          });
        }

        edges.push({
          id: `edge:${dsId}->DATASET_HAS_FIELD->${fldId}`,
          type: "DATASET_HAS_FIELD",
          layer: "logical",
          origin: "declared",
          source: dsId,
          target: fldId,
          label: "field",
          provenance: fLoc
        });
      });

      datasetFields.set(dsName, fieldSet);

      // Check primary_key columns exist
      if (Array.isArray(ds["primary_key"])) {
        ds["primary_key"].forEach((pkCol, pkIdx) => {
          if (typeof pkCol === "string" && !fieldSet.has(pkCol)) {
            diagnostics.push({
              severity: "error",
              stage: "semantic",
              ruleId: "SM_UNRESOLVED_KEY_COLUMN",
              message: `primary_key column "${pkCol}" is not declared in dataset "${dsName}".`,
              remediation: `Declare field "${pkCol}" in dataset "${dsName}.fields".`,
              location: parsed.locatePointer(
                `${pointerPrefix}/datasets/${dsIdx}/primary_key/${pkIdx}`
              )
            });
          }
        });
      }
      if (Array.isArray(ds["unique_keys"])) {
        ds["unique_keys"].forEach((key, keyIdx) => {
          if (!Array.isArray(key)) return;
          key.forEach((column, columnIdx) => {
            if (typeof column === "string" && !fieldSet.has(column)) {
              diagnostics.push({
                severity: "error",
                stage: "semantic",
                ruleId: "SM_UNRESOLVED_KEY_COLUMN",
                message: `unique_keys column "${column}" is not declared in dataset "${dsName}".`,
                remediation: `Declare field "${column}" in "${dsName}.fields" or correct the unique key.`,
                location: parsed.locatePointer(
                  `${pointerPrefix}/datasets/${dsIdx}/unique_keys/${keyIdx}/${columnIdx}`
                )
              });
            }
          });
        });
      }

      // Dataset-scoped metrics
      const dsMetrics = Array.isArray(ds["metrics"]) ? ds["metrics"] : [];
      dsMetrics.forEach((met, mIdx) => {
        if (!isRecord(met) || typeof met["name"] !== "string") return;
        const mName = met["name"];
        const mLoc = parsed.locatePointer(`${pointerPrefix}/datasets/${dsIdx}/metrics/${mIdx}`);
        if (sharedNamespace.has(mName)) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "SM_DUPLICATE_NAME",
            message: `Metric "${mName}" collides with an existing field or metric in dataset "${dsName}".`,
            remediation: "Rename the metric or field so names in the dataset are unique.",
            location: mLoc
          });
        }
        sharedNamespace.add(mName);
        const metId = `metric:${smName}::${dsName}.${mName}`;
        const exprObj = isRecord(met["expression"]) ? met["expression"] : {};
        const sql = typeof exprObj["sql"] === "string" ? exprObj["sql"] : null;
        const analysis = sql === null ? null : analyzeOssieSql(sql);
        metricNodeIds.set(`${dsName}.${mName}`, metId);
        if (sql === null) {
          diagnostics.push({
            severity: "info",
            stage: "semantic",
            ruleId: "SM_OPAQUE_EXPRESSION",
            message: `Dataset metric "${dsName}.${mName}" has no portable OSSIE_SQL_2026 sql expression; marked Opaque.`,
            remediation: "Add expression.sql in OSSIE_SQL_2026 if portable lineage is desired.",
            location: mLoc
          });
        } else if (analysis?.parseStatus === "opaque") {
          diagnostics.push({
            severity: "info",
            stage: "semantic",
            ruleId: "SM_OPAQUE_EXPRESSION",
            message: `Dataset metric "${dsName}.${mName}" has an opaque OSSIE_SQL_2026 expression: ${analysis.opaqueReason ?? "references could not be verified"}.`,
            remediation: "Retain the expression without claiming unverified column lineage.",
            location: mLoc
          });
        }
        addNode({
          id: metId,
          kind: "metric",
          layer: "logical",
          qualifiedName: `${dsName}.${mName}`,
          localName: mName,
          label: typeof met["display_name"] === "string" ? met["display_name"] : mName,
          definition: typeof met["description"] === "string" ? met["description"] : null,
          attributes: {
            scope: "dataset",
            ownerId: dsId,
            datasetName: dsName,
            datatype: met["datatype"] ?? null,
            expression: exprObj,
            parseStatus: analysis?.parseStatus ?? "opaque",
            opaqueReason:
              analysis?.parseStatus === "opaque"
                ? analysis.opaqueReason
                : sql === null
                  ? "No portable expression.sql declared"
                  : null,
            grain: { scope: "dataset", datasetId: dsId, datasetName: dsName },
            extendedMetadata: isRecord(met["extended_metadata"])
              ? met["extended_metadata"]
              : {}
          },
          provenance: mLoc
        });
        if (sql !== null && analysis) {
          pendingSqlExpressions.push({
            nodeId: metId,
            expression: sql,
            analysis,
            location: mLoc,
            ownerLabel: `Dataset metric "${dsName}.${mName}"`
          });
        }
        edges.push({
          id: `edge:${dsId}->DATASET_HAS_METRIC->${metId}`,
          type: "DATASET_HAS_METRIC",
          layer: "logical",
          origin: "declared",
          source: dsId,
          target: metId,
          label: "metric",
          provenance: mLoc
        });
      });
    });

    // Dataset relationships (`cardinality` omitted defaults to `"ManyToOne"` per Ossie core-spec!)
    const relsArr = Array.isArray(smObj["relationships"]) ? smObj["relationships"] : [];
    relsArr.forEach((rel, rIdx) => {
      if (!isRecord(rel) || typeof rel["name"] !== "string") return;
      const rLoc = parsed.locatePointer(`${pointerPrefix}/relationships/${rIdx}`);
      const fromDs = typeof rel["from"] === "string" ? rel["from"] : "";
      const toDs = typeof rel["to"] === "string" ? rel["to"] : "";
      const fromCols = Array.isArray(rel["from_columns"])
        ? rel["from_columns"].filter((c): c is string => typeof c === "string")
        : [];
      const toCols = Array.isArray(rel["to_columns"])
        ? rel["to_columns"].filter((c): c is string => typeof c === "string")
        : [];

      if (
        !datasetFields.has(fromDs) ||
        !datasetFields.has(toDs) ||
        fromCols.length !== toCols.length
      ) {
        diagnostics.push({
          severity: "error",
          stage: "semantic",
          ruleId: "SM_INVALID_RELATIONSHIP",
          message: `Dataset relationship "${rel["name"]}" has invalid dataset reference or mismatched column arity.`,
          remediation: "Ensure from/to datasets exist and from_columns/to_columns have equal length.",
          location: rLoc
        });
      } else {
        const effectiveCardinality =
          rel["cardinality"] === "OneToOne" ||
          rel["cardinality"] === "OneToMany" ||
          rel["cardinality"] === "ManyToOne"
            ? rel["cardinality"]
            : "ManyToOne";
        const dRelId = `dsrel:${smName}::${rel["name"]}`;
        addNode({
          id: dRelId,
          kind: "dataset_relationship",
          layer: "logical",
          qualifiedName: `${smName}.${rel["name"]}`,
          localName: rel["name"],
          label: rel["name"],
          multiplicity: effectiveCardinality,
          attributes: {
            declaredCardinality: rel["cardinality"] ?? null,
            effectiveCardinality,
            fromDatasetId: `dataset:${smName}::${fromDs}`,
            toDatasetId: `dataset:${smName}::${toDs}`,
            fromColumns: fromCols,
            toColumns: toCols,
            grain: { from: fromDs, to: toDs }
          },
          provenance: rLoc
        });
        edges.push({
          id: `edge:dataset:${smName}::${fromDs}->DATASET_JOIN->dataset:${smName}::${toDs}#${rel["name"]}`,
          type: "DATASET_JOIN",
          layer: "logical",
          origin: "declared",
          source: `dataset:${smName}::${fromDs}`,
          target: `dataset:${smName}::${toDs}`,
          label: `${rel["name"]} (${effectiveCardinality})`,
          metadata: {
            datasetRelationshipId: dRelId,
            declaredCardinality: rel["cardinality"] ?? null,
            effectiveCardinality,
            fromColumns: fromCols,
            toColumns: toCols
          },
          provenance: rLoc
        });
      }
    });

    // Model-scoped metrics
    const modelMetrics = Array.isArray(smObj["metrics"]) ? smObj["metrics"] : [];
    modelMetrics.forEach((met, mIdx) => {
      if (!isRecord(met) || typeof met["name"] !== "string") return;
      const mName = met["name"];
      const mLoc = parsed.locatePointer(`${pointerPrefix}/metrics/${mIdx}`);
      const metId = `metric:${smName}::${mName}`;
      const exprObj = isRecord(met["expression"]) ? met["expression"] : {};
      const sqlStr = typeof exprObj["sql"] === "string" ? exprObj["sql"] : null;
      const analysis = sqlStr === null ? null : analyzeOssieSql(sqlStr);
      metricNodeIds.set(`${smName}.${mName}`, metId);
      if (!sqlStr) {
        diagnostics.push({
          severity: "info",
          stage: "semantic",
          ruleId: "SM_OPAQUE_EXPRESSION",
          message: `Model metric "${mName}" has no portable OSSIE_SQL_2026 sql expression; marked Opaque.`,
          remediation: "Add expression.sql in OSSIE_SQL_2026 if portable lineage is desired.",
          location: mLoc
        });
      }
      addNode({
        id: metId,
        kind: "metric",
        layer: "logical",
        qualifiedName: `${smName}.${mName}`,
        localName: mName,
        label: typeof met["display_name"] === "string" ? met["display_name"] : mName,
        definition: typeof met["description"] === "string" ? met["description"] : null,
        attributes: {
          scope: "model",
          ownerId: smNodeId,
          datatype: met["datatype"] ?? null,
          expression: exprObj,
          parseStatus: analysis?.parseStatus ?? "opaque",
          opaqueReason:
            analysis?.parseStatus === "opaque"
              ? analysis.opaqueReason
              : sqlStr
                ? null
                : "No portable expression.sql declared",
          grain: { scope: "model", datasetIds: [] },
          extendedMetadata: isRecord(met["extended_metadata"])
            ? met["extended_metadata"]
            : {}
        },
        provenance: mLoc
      });
      if (sqlStr && analysis) {
      if (analysis.parseStatus === "opaque") {
        diagnostics.push({
          severity: "info",
          stage: "semantic",
          ruleId: "SM_OPAQUE_EXPRESSION",
          message: `Model metric "${mName}" has an opaque OSSIE_SQL_2026 expression: ${analysis.opaqueReason ?? "references could not be verified"}.`,
          remediation: "Retain the expression without claiming unverified column lineage.",
          location: mLoc
        });
      }
      pendingSqlExpressions.push({
        nodeId: metId,
        expression: sqlStr,
        analysis,
        location: mLoc,
        ownerLabel: `Model metric "${mName}"`
      });
      }
    });

    const resolveIdentifier = (
      map: Map<string, string>,
      name: string,
      quoted: boolean
    ): string | null => {
      const exact = map.get(name);
      if (exact) return exact;
      if (quoted) return null;
      const normalized = name.toUpperCase();
      const matches = [...map.entries()].filter(([key]) => key.toUpperCase() === normalized);
      return matches.length === 1 ? matches[0]?.[1] ?? null : null;
    };
    const resolveQualifiedReference = (
      map: Map<string, string>,
      datasetName: string,
      referenceName: string,
      datasetQuoted: boolean,
      referenceQuoted: boolean
    ): string | null => {
      const matches = [...map.entries()].filter(([key]) => {
        const separator = key.lastIndexOf(".");
        if (separator <= 0) return false;
        const mappedDataset = key.slice(0, separator);
        const mappedReference = key.slice(separator + 1);
        const datasetMatches = datasetQuoted
          ? mappedDataset === datasetName
          : mappedDataset.toUpperCase() === datasetName.toUpperCase();
        const referenceMatches = referenceQuoted
          ? mappedReference === referenceName
          : mappedReference.toUpperCase() === referenceName.toUpperCase();
        return datasetMatches && referenceMatches;
      });
      return matches.length === 1 ? matches[0]?.[1] ?? null : null;
    };

    const nodeByIdForSql = new Map(nodes.map((node) => [node.id, node]));
    for (const pending of pendingSqlExpressions) {
      if (pending.analysis.parseStatus !== "parsed") continue;
      const resolvedReferences = pending.analysis.references.map((ref) => {
        const datasetId = resolveIdentifier(datasetIds, ref.dataset, ref.datasetQuoted);
        const referenceMap = ref.kind === "metric" ? metricNodeIds : fieldNodeIds;
        const targetId = resolveQualifiedReference(
          referenceMap,
          ref.dataset,
          ref.name,
          ref.datasetQuoted,
          ref.nameQuoted
        );
        return { ref, datasetId, targetId };
      });
      const unresolved = resolvedReferences.filter(
        (reference) => !reference.datasetId || !reference.targetId
      );
      if (unresolved.length > 0) {
        for (const reference of unresolved) {
          diagnostics.push({
            severity: "info",
            stage: "semantic",
            ruleId: "SM_OPAQUE_EXPRESSION",
            message: `${pending.ownerLabel} references undeclared ${reference.ref.kind} "${reference.ref.raw}"; expression lineage is suppressed.`,
            remediation:
              "Declare the referenced dataset field/metric or correct the expression before relying on lineage.",
            location: pending.location
          });
        }
        const sourceNode = nodeByIdForSql.get(pending.nodeId);
        if (sourceNode?.attributes) {
          sourceNode.attributes = {
            ...sourceNode.attributes,
            parseStatus: "opaque",
            opaqueReason: "One or more qualified references could not be resolved"
          };
        }
        continue;
      }

      const sourceNode = nodeByIdForSql.get(pending.nodeId);
      for (const [referenceIndex, reference] of resolvedReferences.entries()) {
        const { ref, datasetId, targetId } = reference;
        if (!datasetId || !targetId) continue;
        if (ref.kind === "field") {
          edges.push({
            id: `edge:${pending.nodeId}->REFERENCES_FIELD->${targetId}@${referenceIndex}`,
            type: "REFERENCES_FIELD",
            layer: "logical",
            origin: "parsed_expression",
            source: pending.nodeId,
            target: targetId,
            label: ref.raw,
            metadata: {
              expression: pending.expression,
              reference: ref.raw,
              referenceKind: "field",
              dialect: "OSSIE_SQL_2026",
              isRecursive: pending.nodeId === targetId
            },
            provenance: pending.location
          });
        } else {
          edges.push({
            id: `edge:${pending.nodeId}->EVALUATES_METRIC->${targetId}@${referenceIndex}`,
            type: "EVALUATES_METRIC",
            layer: "logical",
            origin: "parsed_expression",
            source: pending.nodeId,
            target: targetId,
            label: `AGG(${ref.raw})`,
            metadata: {
              expression: pending.expression,
              reference: ref.raw,
              referenceKind: "aggregate_metric",
              dialect: "OSSIE_SQL_2026",
              isRecursive: pending.nodeId === targetId
            },
            provenance: pending.location
          });
        }
        if (sourceNode?.kind === "metric" && sourceNode.attributes?.["scope"] === "model") {
          const grain = isRecord(sourceNode.attributes["grain"])
            ? sourceNode.attributes["grain"]
            : { scope: "model", datasetIds: [] };
          const existingDatasetIds = Array.isArray(grain["datasetIds"])
            ? grain["datasetIds"].filter((id): id is string => typeof id === "string")
            : [];
          if (!existingDatasetIds.includes(datasetId)) {
            sourceNode.attributes = {
              ...sourceNode.attributes,
              grain: {
                scope: "model",
                datasetIds: [...existingDatasetIds, datasetId].sort()
              }
            };
          }
        }
      }
    }

    semanticModelByName.set(smName, {
      modelNodeId: smNodeId,
      relPath: parsed.relativePath,
      datasetFields,
      fieldNodeIds,
      metricNodeIds
    });
    if (!pointerPrefix) {
      semanticModelByPath.set(parsed.relativePath, smName);
    }
  };

  const handleSemanticModelDocument = (parsed: ParsedSourceDocument): void => {
    if (isRecord(parsed.value)) ingestSemanticModelObject(parsed.value, parsed, "");
  };

  const handleOntologyDocument = (
    parsed: ParsedSourceDocument,
    docMeta: CanonicalDocument
  ): void => {
    if (!isRecord(parsed.value)) return;
    const ontVal = parsed.value;
    const ontName = typeof ontVal["name"] === "string" ? ontVal["name"] : parsed.name;
    const ontNodeId = `ontology:${ontName}`;
    const prefixes = docMeta.prefixes ?? {};
    const domainInfo = domainByOntologyRelPath.get(docMeta.relativePath);
    const domainAllowedDeps = domainInfo
      ? new Set<string>([domainInfo.domainKey, ...domainInfo.dependsOn])
      : null;

    ontologyMetaByName.set(ontName, {
      id: ontNodeId,
      relPath: docMeta.relativePath,
      prefixes
    });
    ontologyMetaByPath.set(docMeta.relativePath, { id: ontNodeId, name: ontName });

    addNode({
      id: ontNodeId,
      kind: "ontology",
      layer: "ontological",
      domainId: domainInfo?.domainNodeId ?? null,
      qualifiedName: ontName,
      localName: ontName,
      label: ontName,
      definition: typeof ontVal["description"] === "string" ? ontVal["description"] : null,
      annotations: isRecord(ontVal["annotations"]) ? ontVal["annotations"] : {},
      attributes: {
        requires: Array.isArray(ontVal["requires"]) ? ontVal["requires"] : [],
        prefixes
      },
      provenance: parsed.locatePointer("/")
    });

    const components = Array.isArray(ontVal["ontology"]) ? ontVal["ontology"] : [];
    const seenConceptInOntology = new Set<string>();

    components.forEach((comp, compIdx) => {
      if (!isRecord(comp) || typeof comp["concept"] !== "string") return;
      const cName = comp["concept"];
      const cLoc = parsed.locatePointer(`/ontology/${compIdx}`);

      if (OSSIE_BUILTIN_NAMES.has(cName)) {
        diagnostics.push({
          severity: "error",
          stage: "semantic",
          ruleId: "ONT_RESERVED_BUILTIN_REDECLARED",
          message: `Concept "${cName}" redeclares a reserved Apache Ossie built-in concept.`,
          remediation: `Remove "${cName}" and reference the built-in concept directly.`,
          location: parsed.locatePointer(`/ontology/${compIdx}/concept`)
        });
        return;
      }

      if (seenConceptInOntology.has(cName)) {
        diagnostics.push({
          severity: "error",
          stage: "semantic",
          ruleId: "ONT_DUPLICATE_CONCEPT",
          message: `Duplicate concept "${cName}" in ontology "${ontName}".`,
          remediation: "Ensure each concept name is declared once.",
          location: parsed.locatePointer(`/ontology/${compIdx}/concept`)
        });
        return;
      }
      seenConceptInOntology.add(cName);

      const conceptId =
        hasGovernedRegistry || cName.includes(".")
          ? `concept:${cName}`
          : `concept:${ontName}::${cName}`;
      if (conceptNodeById.has(conceptId)) {
        diagnostics.push({severity:"error", stage:"semantic", ruleId:"ONT_DUPLICATE_CONCEPT",
          message:`The workspace already declares "${cName}".`, remediation:"Use distinct qualified names in the governed workspace.",
          location:parsed.locatePointer(`/ontology/${compIdx}/concept`)});
        return;
      }

      let iriInfo: CanonicalNode["iri"] = null;
      if (typeof comp["iri"] === "string") {
        const exp = expandQNameOrIri(comp["iri"], prefixes);
        if (!exp.valid) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "ONT_INVALID_PREFIX_OR_QNAME",
            message: `Concept "${cName}" has IRI "${comp["iri"]}" with undeclared prefix or invalid scheme.`,
            remediation: "Declare the QName prefix in top-level prefixes or provide a full IRI.",
            location: parsed.locatePointer(`/ontology/${compIdx}/iri`)
          });
        }
        iriInfo = { raw: exp.raw, expanded: exp.expanded, prefix: exp.prefix };
      }

      const cType = comp["type"] === "ValueType" ? "ValueType" : "EntityType";
      const aiCtx = comp["ai_context"];
      const aiSynonyms =
        isRecord(aiCtx) && Array.isArray(aiCtx["synonyms"])
          ? aiCtx["synonyms"].filter((s): s is string => typeof s === "string")
          : [];

      const knownConceptKeys = new Set([
        "concept",
        "type",
        "description",
        "extends",
        "derived_by",
        "identify_by",
        "requires",
        "relationships",
        "annotations",
        "iri",
        "ai_context"
      ]);
      const extraExtensions: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(comp)) {
        if (!knownConceptKeys.has(k)) extraExtensions[k] = v;
      }

      const conceptNode: CanonicalNode = {
        id: conceptId,
        kind: "concept",
        layer: "ontological",
        domainId: domainInfo?.domainNodeId ?? null,
        qualifiedName: cName,
        localName: cName.includes(".") ? (cName.split(".").at(-1) ?? cName) : cName,
        label:
          isRecord(comp["annotations"]) && typeof comp["annotations"]["rdfs:label"] === "string"
            ? comp["annotations"]["rdfs:label"]
            : cName.includes(".")
              ? (cName.split(".").at(-1) ?? cName)
              : cName,
        conceptType: cType,
        definition: typeof comp["description"] === "string" ? comp["description"] : null,
        synonyms: [...aiSynonyms],
        iri: iriInfo,
        attributes: {
          ontologyName: ontName,
          identifyBy: Array.isArray(comp["identify_by"]) ? comp["identify_by"] : [],
          requires: Array.isArray(comp["requires"]) ? comp["requires"] : [],
          derivedBy: Array.isArray(comp["derived_by"]) ? comp["derived_by"] : [],
          requiresPath: `/ontology/${compIdx}/requires`,
          derivedByPath: `/ontology/${compIdx}/derived_by`,
          aiContext: aiCtx ?? null
        },
        annotations: isRecord(comp["annotations"]) ? comp["annotations"] : {},
        extensions: extraExtensions,
        provenance: cLoc
      };

      addNode(conceptNode);
      conceptNodeById.set(conceptId, conceptNode);
      conceptAliasMap.set(`${ontName}::${cName}`, conceptId);
      if (!conceptAliasMap.has(cName)) {
        conceptAliasMap.set(cName, conceptId);
      }

      pendingConcepts.push({
        conceptNode,
        rawComp: comp,
        compIdx,
        ontologyName: ontName,
        prefixes,
        parsed,
        domainKey: domainInfo?.domainKey ?? null,
        domainAllowedDeps
      });
    });
  };

  const handleOssieOntologyAndSemanticModelDocuments = (): void => {
    for (const { parsed, docMeta } of parsedDocs) {
      if (docMeta.detectedKind === "ossie_semantic_model") {
        handleSemanticModelDocument(parsed);
      } else if (docMeta.detectedKind === "ossie_ontology" && isRecord(parsed.value)) {
        handleOntologyDocument(parsed, docMeta);
      }
    }
  };
  handleOssieOntologyAndSemanticModelDocuments();

  const resolveConceptRef = (ontologyName: string, refName: string): string | null => {
    return (
      conceptAliasMap.get(`${ontologyName}::${refName}`) ??
      conceptAliasMap.get(refName) ??
      null
    );
  };

  // 3. Second pass on Ontology Concepts: `extends`, `relationships` (n-ary RoleBindings), `identify_by`, `verbalizes`
  const relationshipByConceptAndName = new Map<
    string,
    { relNode: CanonicalNode; arity: number; ownerConceptId: string }
  >();

  const handleOntologyConceptDeclarations = (): void => {
    for (const item of pendingConcepts) {
      const { conceptNode, rawComp, compIdx, ontologyName, prefixes, parsed, domainAllowedDeps } =
        item;
      const extendsArr = Array.isArray(rawComp["extends"])
        ? rawComp["extends"].filter((x): x is string => typeof x === "string")
        : [];

      if (conceptNode.conceptType === "EntityType" && extendsArr.length === 0) {
        edges.push({
          id: `edge:${conceptNode.id}->EXTENDS->builtin:Any`,
          type: "EXTENDS",
          layer: "ontological",
          origin: "implicit_builtin",
          source: conceptNode.id,
          target: "builtin:Any",
          label: "extends (implicit)",
          provenance: conceptNode.provenance
        });
      }

      extendsArr.forEach((supName, extIdx) => {
        const supLoc = parsed.locatePointer(`/ontology/${compIdx}/extends/${extIdx}`);
        const targetId = resolveConceptRef(ontologyName, supName);
        if (!targetId) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "ONT_UNRESOLVED_EXTENDS",
            message: `Concept "${conceptNode.qualifiedName}" extends undeclared concept "${supName}".`,
            remediation: `Declare "${supName}" in the ontology or use a valid built-in concept.`,
            location: supLoc
          });
          return;
        }
        const targetNode = conceptNodeById.get(targetId);
        if (targetNode) {
          const targetIsEntity =
            targetNode.conceptType === "EntityType" || targetNode.id === "builtin:Any";
          const sourceIsEntity = conceptNode.conceptType === "EntityType";
          if (sourceIsEntity !== targetIsEntity) {
            diagnostics.push({
              severity: "error",
              stage: "semantic",
              ruleId: "ONT_EXTENDS_KIND_MISMATCH",
              message: `${conceptNode.conceptType} "${conceptNode.qualifiedName}" cannot extend ${targetNode.conceptType} "${supName}".`,
              remediation:
                "EntityTypes may only extend EntityTypes (or Any); ValueTypes must extend ValueTypes (or built-in value types).",
              location: supLoc
            });
          }
        }
        edges.push({
          id: `edge:${conceptNode.id}->EXTENDS->${targetId}`,
          type: "EXTENDS",
          layer: "ontological",
          origin: "declared",
          source: conceptNode.id,
          target: targetId,
          label: "extends",
          provenance: supLoc
        });
      });

      // Relationships (Role 0 = owning concept; Roles 1..n-1 = declared roles[])
      const relsArr = Array.isArray(rawComp["relationships"]) ? rawComp["relationships"] : [];
      const seenRelNames = new Set<string>();

      relsArr.forEach((rel, relIdx) => {
        if (!isRecord(rel) || typeof rel["name"] !== "string") return;
        const rName = rel["name"];
        const rLoc = parsed.locatePointer(`/ontology/${compIdx}/relationships/${relIdx}`);

        if (seenRelNames.has(rName)) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "ONT_DUPLICATE_RELATIONSHIP",
            message: `Duplicate relationship "${rName}" on concept "${conceptNode.qualifiedName}".`,
            remediation: "Give each relationship under a concept a unique name.",
            location: parsed.locatePointer(`/ontology/${compIdx}/relationships/${relIdx}/name`)
          });
          return;
        }
        seenRelNames.add(rName);

        const relNodeId = `${conceptNode.id}#rel:${rName}`;
        const rawRoles = Array.isArray(rel["roles"]) ? rel["roles"] : [];
        const roleBindings: RoleBinding[] = [
          {
            position: 0,
            conceptId: conceptNode.id,
            roleName: null,
            implicitFirstRole: true,
            provenance: conceptNode.provenance
          }
        ];

        const conceptCountsInRoles = new Map<string, number>([[conceptNode.id, 1]]);

        rawRoles.forEach((roleObj, roleIdx) => {
          if (!isRecord(roleObj) || typeof roleObj["concept"] !== "string") return;
          const roleConceptRaw = roleObj["concept"];
          const roleLoc = parsed.locatePointer(
            `/ontology/${compIdx}/relationships/${relIdx}/roles/${roleIdx}`
          );
          const resolvedRoleConceptId = resolveConceptRef(ontologyName, roleConceptRaw);
          if (!resolvedRoleConceptId) {
            diagnostics.push({
              severity: "error",
              stage: "semantic",
              ruleId: "ONT_UNRESOLVED_ROLE_CONCEPT",
              message: `Role ${roleIdx + 1} of "${conceptNode.qualifiedName}.${rName}" references undeclared concept "${roleConceptRaw}".`,
              remediation: `Declare "${roleConceptRaw}" or reference a built-in concept.`,
              location: roleLoc
            });
            return;
          }

          // Domain dependency check (`CMP_DOMAIN_DEP_VIOLATION`)
          const targetNode = conceptNodeById.get(resolvedRoleConceptId);
          const targetDomKey = targetNode?.domainId?.replace(/^domain:/, "") ?? null;
          if (domainAllowedDeps && targetDomKey && !domainAllowedDeps.has(targetDomKey)) {
            diagnostics.push({
              severity: "warning",
              stage: "companion",
              ruleId: "CMP_DOMAIN_DEP_VIOLATION",
              message: `Concept "${conceptNode.qualifiedName}" references "${roleConceptRaw}" in domain "${targetDomKey}" not listed in depends_on.`,
              remediation: `Add "${targetDomKey}" to depends_on in model.yaml or adjust the target.`,
              location: roleLoc
            });
          }

          const roleName = typeof roleObj["name"] === "string" ? roleObj["name"] : null;
          const priorCount = conceptCountsInRoles.get(resolvedRoleConceptId) ?? 0;
          if (priorCount >= 1 && !roleName) {
            diagnostics.push({
              severity: "error",
              stage: "semantic",
              ruleId: "ONT_AMBIGUOUS_REPEATED_ROLE",
              message: `Concept "${roleConceptRaw}" plays multiple roles in "${conceptNode.qualifiedName}.${rName}" without a distinguishing role name.`,
              remediation: `Add a non-empty "name" property on the additional role played by "${roleConceptRaw}".`,
              location: roleLoc
            });
          }
          conceptCountsInRoles.set(resolvedRoleConceptId, priorCount + 1);

          roleBindings.push({
            position: roleIdx + 1,
            conceptId: resolvedRoleConceptId,
            roleName,
            implicitFirstRole: false,
            annotations: isRecord(roleObj["annotations"]) ? roleObj["annotations"] : {},
            provenance: roleLoc
          });
        });

        const arity = 1 + rawRoles.length;
        // Ontology multiplicity: omitted = null (unconstrained M:N set semantics)
        const mult =
          rel["multiplicity"] === "ManyToOne" || rel["multiplicity"] === "OneToOne"
            ? rel["multiplicity"]
            : null;

        if (mult === "OneToOne" && arity !== 2) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "ONT_INVALID_MULTIPLICITY",
            message: `Relationship "${conceptNode.qualifiedName}.${rName}" has arity ${arity} and cannot use OneToOne multiplicity.`,
            remediation: "Use OneToOne only on binary relationships (1 additional role).",
            location: parsed.locatePointer(
              `/ontology/${compIdx}/relationships/${relIdx}/multiplicity`
            )
          });
        } else if (mult === "ManyToOne" && arity < 2) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "ONT_INVALID_MULTIPLICITY",
            message: `Unary relationship "${conceptNode.qualifiedName}.${rName}" cannot declare ManyToOne multiplicity.`,
            remediation: "Omit multiplicity on unary flag relationships.",
            location: parsed.locatePointer(
              `/ontology/${compIdx}/relationships/${relIdx}/multiplicity`
            )
          });
        }

        let relIri: CanonicalNode["iri"] = null;
        if (typeof rel["iri"] === "string") {
          const exp = expandQNameOrIri(rel["iri"], prefixes);
          if (!exp.valid) {
            diagnostics.push({
              severity: "error",
              stage: "semantic",
              ruleId: "ONT_INVALID_PREFIX_OR_QNAME",
              message: `Relationship "${conceptNode.qualifiedName}.${rName}" has IRI "${rel["iri"]}" with undeclared QName prefix.`,
              remediation: "Declare the prefix in top-level prefixes.",
              location: parsed.locatePointer(`/ontology/${compIdx}/relationships/${relIdx}/iri`)
            });
          }
          relIri = { raw: exp.raw, expanded: exp.expanded, prefix: exp.prefix };
        }

        const verbalizes = Array.isArray(rel["verbalizes"])
          ? rel["verbalizes"].filter((v): v is string => typeof v === "string")
          : [];

        // Validate `verbalizes` placeholders against role players
        const validPlaceholderConcepts = new Set<string>();
        const validPlaceholderRoleNames = new Set<string>();
        for (const rb of roleBindings) {
          const cNode = conceptNodeById.get(rb.conceptId);
          if (cNode?.qualifiedName) validPlaceholderConcepts.add(cNode.qualifiedName);
          if (cNode?.localName) validPlaceholderConcepts.add(cNode.localName);
          if (rb.roleName) validPlaceholderRoleNames.add(rb.roleName);
        }

        verbalizes.forEach((vStr, vIdx) => {
          for (const ph of extractPlaceholders(vStr)) {
            const conceptMatches = validPlaceholderConcepts.has(ph.concept);
            const roleMatches = !ph.roleName || validPlaceholderRoleNames.has(ph.roleName);
            if (!conceptMatches || !roleMatches) {
              diagnostics.push({
                severity: "warning",
                stage: "semantic",
                ruleId: "ONT_VERBALIZES_UNBOUND_PLACEHOLDER",
                message: `Verbalization placeholder "{${ph.roleName ? `${ph.concept}:${ph.roleName}` : ph.concept}}" does not match any role on "${conceptNode.qualifiedName}.${rName}".`,
                remediation:
                  "Ensure every {Concept} or {Concept:roleName} placeholder matches a role player on this relationship.",
                location: parsed.locatePointer(
                  `/ontology/${compIdx}/relationships/${relIdx}/verbalizes/${vIdx}`
                )
              });
            }
          }
        });

        const relNode: CanonicalNode = {
          id: relNodeId,
          kind: "ontology_relationship",
          layer: "ontological",
          domainId: conceptNode.domainId ?? null,
          qualifiedName: `${conceptNode.qualifiedName}.${rName}`,
          localName: rName,
          label: rName,
          definition: typeof rel["description"] === "string" ? rel["description"] : null,
          iri: relIri,
          roles: roleBindings,
          multiplicity: mult,
          verbalizes,
          attributes: {
            ownerConceptId: conceptNode.id,
            arity,
            requires: Array.isArray(rel["requires"]) ? rel["requires"] : [],
            derivedBy: Array.isArray(rel["derived_by"]) ? rel["derived_by"] : [],
            requiresPath: `/ontology/${compIdx}/relationships/${relIdx}/requires`,
            derivedByPath: `/ontology/${compIdx}/relationships/${relIdx}/derived_by`
          },
          annotations: isRecord(rel["annotations"]) ? rel["annotations"] : {},
          provenance: rLoc
        };

        addNode(relNode);
        relationshipByConceptAndName.set(`${conceptNode.id}::${rName}`, {
          relNode,
          arity,
          ownerConceptId: conceptNode.id
        });

        edges.push({
          id: `edge:${conceptNode.id}->DECLARES_RELATIONSHIP->${relNodeId}`,
          type: "DECLARES_RELATIONSHIP",
          layer: "ontological",
          origin: "declared",
          source: conceptNode.id,
          target: relNodeId,
          label: rName,
          provenance: rLoc
        });

        for (const rb of roleBindings) {
          edges.push({
            id: `edge:${relNodeId}->HAS_ROLE:${rb.position}->${rb.conceptId}`,
            type: "HAS_ROLE",
            layer: "ontological",
            origin: "declared",
            source: relNodeId,
            target: rb.conceptId,
            label: rb.roleName ? `role ${rb.position} (${rb.roleName})` : `role ${rb.position}`,
            metadata: { position: rb.position, roleName: rb.roleName },
            provenance: rb.provenance ?? rLoc
          });
        }
      });
    }
  };
  handleOntologyConceptDeclarations();

  // 4. Check `extends` cycles & ValueType built-in base grounding
  const extendsAdj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.type !== "EXTENDS") continue;
    const list = extendsAdj.get(e.source) ?? [];
    list.push(e.target);
    extendsAdj.set(e.source, list);
  }

  const reportedCycleNodes = new Set<string>();
  for (const item of pendingConcepts) {
    const startId = item.conceptNode.id;
    const visited = new Set<string>();
    const stack = new Set<string>();
    let hasCycle = false;
    let reachesBuiltinValueType = false;

    const dfs = (curr: string): void => {
      if (stack.has(curr)) {
        hasCycle = true;
        return;
      }
      if (curr.startsWith("builtin:")) {
        const bName = curr.slice("builtin:".length);
        if (OSSIE_BUILTIN_VALUE_TYPES.has(bName)) reachesBuiltinValueType = true;
      }
      if (visited.has(curr)) return;
      visited.add(curr);
      stack.add(curr);
      for (const nxt of extendsAdj.get(curr) ?? []) {
        dfs(nxt);
      }
      stack.delete(curr);
    };

    dfs(startId);
    if (hasCycle && !reportedCycleNodes.has(startId)) {
      reportedCycleNodes.add(startId);
      diagnostics.push({
        severity: "error",
        stage: "semantic",
        ruleId: "ONT_EXTENDS_CYCLE",
        message: `Cycle detected in extends hierarchy involving "${item.conceptNode.qualifiedName}".`,
        remediation: "Break the supertype cycle so extends forms a directed acyclic graph.",
        location: item.conceptNode.provenance as SourceLocation
      });
    } else if (
      item.conceptNode.conceptType === "ValueType" &&
      !reachesBuiltinValueType &&
      !diagnostics.some(
        (d) =>
          (d.ruleId === "ONT_UNRESOLVED_EXTENDS" || d.ruleId === "ONT_EXTENDS_KIND_MISMATCH") &&
          d.location.documentId === (item.conceptNode.provenance as SourceLocation).documentId
      )
    ) {
      diagnostics.push({
        severity: "error",
        stage: "semantic",
        ruleId: "ONT_EXTENDS_KIND_MISMATCH",
        message: `ValueType "${item.conceptNode.qualifiedName}" does not directly or transitively extend a built-in ValueType.`,
        remediation:
          "Ensure every ValueType extends Boolean, Date, DateTime, Decimal, Float, Integer, or String.",
        location: item.conceptNode.provenance as SourceLocation
      });
    }
  }

  // Helper to resolve inherited or direct relationship on a concept
  const findRelationshipOnConceptOrSupertypes = (
    conceptId: string,
    relName: string
  ): { relNode: CanonicalNode; arity: number } | null => {
    const cleanName = relName.includes(".") ? (relName.split(".").at(-1) ?? relName) : relName;
    const queue = [conceptId];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (seen.has(curr)) continue;
      seen.add(curr);
      const hit = relationshipByConceptAndName.get(`${curr}::${cleanName}`);
      if (hit) return hit;
      for (const sup of extendsAdj.get(curr) ?? []) {
        queue.push(sup);
      }
    }
    return null;
  };

  const findRelationshipPath = (
    conceptId: string,
    relationshipPath: string
  ): { relNode: CanonicalNode; arity: number } | null => {
    let currentConceptId = conceptId;
    let lastRelationship: { relNode: CanonicalNode; arity: number } | null = null;
    const segments = relationshipPath
      .split(".")
      .map((segment) => segment.trim())
      .filter(Boolean);
    if (segments.length === 0) return null;
    for (let index = 0; index < segments.length; index++) {
      const relationship = findRelationshipOnConceptOrSupertypes(
        currentConceptId,
        segments[index]!
      );
      if (!relationship) return null;
      lastRelationship = relationship;
      if (index < segments.length - 1) {
        const role = relationship.relNode.roles?.find((binding) => binding.position === 1);
        if (!role) return null;
        currentConceptId = role.conceptId;
      }
    }
    return lastRelationship;
  };

  // Validate `identify_by` across declared and inherited (`extends`) binary relationships
  for (const item of pendingConcepts) {
    const { conceptNode, rawComp, compIdx, parsed } = item;
    const identifyByArr = Array.isArray(rawComp["identify_by"])
      ? rawComp["identify_by"].filter((x): x is string => typeof x === "string")
      : [];
    identifyByArr.forEach((idRelName, idIdx) => {
      const idLoc = parsed.locatePointer(`/ontology/${compIdx}/identify_by/${idIdx}`);
      const relEntry = findRelationshipOnConceptOrSupertypes(conceptNode.id, idRelName);
      if (!relEntry || relEntry.arity !== 2) {
        diagnostics.push({
          severity: "error",
          stage: "semantic",
          ruleId: "ONT_INVALID_IDENTIFY_BY",
          message: !relEntry
            ? `identify_by relationship "${idRelName}" is not declared or inherited on "${conceptNode.qualifiedName}".`
            : `identify_by relationship "${idRelName}" on "${conceptNode.qualifiedName}" has arity ${relEntry.arity}; identifying relationships must be binary (arity 2).`,
          remediation:
            "Reference a declared or inherited binary relationship (1 additional role) in identify_by.",
          location: idLoc
        });
        return;
      }
      edges.push({
        id: `edge:${conceptNode.id}->IDENTIFIED_BY->${relEntry.relNode.id}`,
        type: "IDENTIFIED_BY",
        layer: "ontological",
        origin: "declared",
        source: conceptNode.id,
        target: relEntry.relNode.id,
        label: "identify_by",
        provenance: idLoc
      });
    });
  }

  // Formal ontology expressions retain their text and resolve only declared relationship paths.
  const parsedByDocumentId = new Map(parsedDocs.map((entry) => [entry.docMeta.id, entry.parsed]));
  const formalDerivationNodes = nodes.filter(
    (node) => node.kind === "concept" || node.kind === "ontology_relationship"
  );
  for (const sourceNode of formalDerivationNodes) {
    if (!sourceNode.attributes || sourceNode.provenance.origin !== "source") continue;
    const sourceLocation = sourceNode.provenance as SourceLocation;
    const sourceDocument = parsedByDocumentId.get(sourceNode.provenance.documentId);
    if (!sourceDocument) continue;
    const ownerConceptId =
    sourceNode.kind === "concept"
      ? sourceNode.id
      : typeof sourceNode.attributes["ownerConceptId"] === "string"
        ? sourceNode.attributes["ownerConceptId"]
        : null;
    const ownerConcept = ownerConceptId ? conceptNodeById.get(ownerConceptId) : undefined;
    const ontologyName =
    sourceNode.kind === "concept"
      ? String(sourceNode.attributes["ontologyName"] ?? "")
      : String(ownerConcept?.attributes?.["ontologyName"] ?? "");

    const analyzeFormalArray = (
    value: unknown,
    pathValue: unknown,
    edgeType: "DERIVES_FROM" | "REQUIRES_REF",
    detailsKey: "derivedByDetails" | "requiresDetails"
    ): void => {
    const expressions = Array.isArray(value) ? value : [];
    const pointer = typeof pathValue === "string" ? pathValue : "";
    const details: Record<string, unknown>[] = [];
    expressions.forEach((expressionValue, expressionIndex) => {
      const raw =
        typeof expressionValue === "string"
          ? expressionValue
          : isRecord(expressionValue) && typeof expressionValue["expression"] === "string"
            ? expressionValue["expression"]
            : null;
      if (raw === null) {
        details.push({
          expressionIndex,
          raw: expressionValue,
          parseStatus: "opaque",
          referencedIds: [],
          unresolvedPaths: ["Expression is not a supported string/object form"]
        });
        return;
      }

      const pathTokens = extractOntologyPaths(raw);
      const referencedIds = new Set<string>();
      const unresolvedPaths: string[] = [];
      pathTokens.forEach((token, tokenIndex) => {
        let conceptId: string | null = null;
        let firstRelationshipIndex = 0;
        for (let split = token.segments.length - 1; split >= 1; split--) {
          const candidateName = token.segments.slice(0, split).join(".");
          const candidateId = resolveConceptRef(ontologyName, candidateName);
          if (candidateId) {
            conceptId = candidateId;
            firstRelationshipIndex = split;
            break;
          }
        }
        if (!conceptId) {
          unresolvedPaths.push(token.raw);
          return;
        }

        let currentConceptId = conceptId;
        let resolvedSegmentCount = 0;
        for (
          let segmentIndex = firstRelationshipIndex;
          segmentIndex < token.segments.length;
          segmentIndex++
        ) {
          const relationshipName = token.segments[segmentIndex]!;
          const relationship = findRelationshipOnConceptOrSupertypes(
            currentConceptId,
            relationshipName
          );
          if (!relationship) {
            unresolvedPaths.push(token.raw);
            diagnostics.push({
              severity: "warning",
              stage: "lint",
              ruleId: "LNT_DERIVATION_UNBOUND_ROLE",
              message: `Expression path "${token.raw}" cannot resolve relationship "${relationshipName}" from "${currentConceptId}".`,
              remediation:
                "Bind the expression path to a declared relationship and role player, or retain it as opaque.",
              location: pointer
                ? sourceDocument.locatePointer(`${pointer}/${expressionIndex}`)
                : sourceLocation
            });
            break;
          }
          const targetId = relationship.relNode.id;
          referencedIds.add(targetId);
          const pathThroughSegment = token.segments
            .slice(0, segmentIndex + 1)
            .join(".");
          const expressionLocation = pointer
            ? sourceDocument.locatePointer(`${pointer}/${expressionIndex}`)
            : sourceLocation;
          edges.push({
            id: `edge:${sourceNode.id}->${edgeType}->${targetId}@${expressionIndex}:${tokenIndex}:${segmentIndex}`,
            type: edgeType,
            layer: sourceNode.layer,
            origin: "parsed_expression",
            source: sourceNode.id,
            target: targetId,
            label: edgeType === "DERIVES_FROM" ? "derived from" : "requires",
            metadata: {
              expression: raw,
              expressionIndex,
              referencedPath: token.raw,
              resolvedPath: pathThroughSegment,
              pathSegmentIndex: segmentIndex - firstRelationshipIndex,
              parseStatus: "parsed",
              isRecursive: sourceNode.id === targetId,
              dependencyKind: "ontology_relationship"
            },
            provenance: expressionLocation
          });
          resolvedSegmentCount++;
          const nextRole = relationship.relNode.roles?.find((role) => role.position === 1);
          if (segmentIndex < token.segments.length - 1) {
            if (!nextRole) {
              unresolvedPaths.push(token.raw);
              break;
            }
            currentConceptId = nextRole.conceptId;
          }
        }
        if (resolvedSegmentCount === 0 && !unresolvedPaths.includes(token.raw)) {
          unresolvedPaths.push(token.raw);
        }
      });
      details.push({
        expressionIndex,
        raw,
        parseStatus: unresolvedPaths.length === 0 && pathTokens.length > 0 ? "parsed" : "opaque",
        referencedIds: [...referencedIds].sort(),
        unresolvedPaths
      });
    });
    sourceNode.attributes = {
      ...sourceNode.attributes,
      [detailsKey]: details
    };
    };

    analyzeFormalArray(
    sourceNode.attributes["derivedBy"],
    sourceNode.attributes["derivedByPath"],
    "DERIVES_FROM",
    "derivedByDetails"
    );
    analyzeFormalArray(
    sourceNode.attributes["requires"],
    sourceNode.attributes["requiresPath"],
    "REQUIRES_REF",
    "requiresDetails"
    );
  }

  // Helper to ingest `concept_mappings[]` (for standalone `mapping.json` and embedded `ontology_mappings`)
  const ingestConceptMappings = (
    mappingNodeId: string,
    targetOntologyName: string,
    pairedSmName: string | null,
    conceptMappingsArr: unknown[],
    parsed: ParsedSourceDocument,
    pointerPrefix: string
  ): void => {
    const smMeta = pairedSmName ? semanticModelByName.get(pairedSmName) : undefined;
    const mappingHeader = nodeById.get(mappingNodeId);
    const isDraftUnbacked = mappingHeader?.attributes?.["isDraftUnbacked"] === true;

    const resolveMapKey = (
      map: Map<string, string>,
      name: string,
      quoted = false
    ): string | null => {
      const exact = map.get(name);
      if (exact) return exact;
      if (quoted) return null;
      const matches = [...map.entries()].filter(
        ([key]) => key.toUpperCase() === name.toUpperCase()
      );
      return matches.length === 1 ? matches[0]?.[1] ?? null : null;
    };

    const resolveQualifiedMapKey = (
      map: Map<string, string>,
      dataset: string,
      name: string,
      datasetQuoted: boolean,
      nameQuoted: boolean
    ): string | null => {
      const matches = [...map.entries()].filter(([key]) => {
        const separator = key.lastIndexOf(".");
        if (separator <= 0) return false;
        const mappedDataset = key.slice(0, separator);
        const mappedName = key.slice(separator + 1);
        return (
          (datasetQuoted
            ? mappedDataset === dataset
            : mappedDataset.toUpperCase() === dataset.toUpperCase()) &&
          (nameQuoted ? mappedName === name : mappedName.toUpperCase() === name.toUpperCase())
        );
      });
      return matches.length === 1 ? matches[0]?.[1] ?? null : null;
    };

    const validateMappingExpression = (
      expr: string,
      loc: SourceLocation,
      ownerSourceId: string,
      evidence: Record<string, unknown> = {}
    ): void => {
      if (!smMeta) return;
      const analysis = analyzeOssieSql(expr);
      if (analysis.parseStatus !== "parsed") return;
      analysis.references.forEach((ref, referenceIndex) => {
        if (ref.kind !== "field") return;
        const datasetName = resolveMapKey(
          new Map([...smMeta.datasetFields.keys()].map((name) => [name, name])),
          ref.dataset,
          ref.datasetQuoted
        );
        const fieldId = resolveQualifiedMapKey(
          smMeta.fieldNodeIds,
          ref.dataset,
          ref.name,
          ref.datasetQuoted,
          ref.nameQuoted
        );
        if (!datasetName || !fieldId) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "MAP_UNRESOLVED_DATASET_FIELD",
            message: `Mapping expression references undeclared dataset.field "${ref.raw}" in semantic model "${pairedSmName}".`,
            remediation: `Verify dataset "${ref.dataset}" and field "${ref.name}" in "${pairedSmName}".`,
            location: loc
          });
          return;
        }
        edges.push({
          id: `edge:${ownerSourceId}->REFERENCES_FIELD->${fieldId}@${encodeURIComponent(loc.path)}:${referenceIndex}`,
          type: "REFERENCES_FIELD",
          layer: "logical",
          origin: "parsed_expression",
          source: ownerSourceId,
          target: fieldId,
          label: ref.raw,
          metadata: {
            expression: expr,
            reference: ref.raw,
            referenceKind: "mapping_field",
            mappingPath: loc.path,
            dialect: "OSSIE_SQL_2026",
            isDraftUnbacked,
            ...evidence
          },
          provenance: loc
        });
      });
    };

    const walkReferentMappings = (
      conceptId: string,
      refArr: unknown[],
      ptr: string,
      ownerMapNodeId: string,
      mappingKind: "object_mapping" | "link_object_mapping"
    ): void => {
      refArr.forEach((rm, rmIdx) => {
        if (!isRecord(rm) || typeof rm["relationship"] !== "string") return;
        const rmLoc = parsed.locatePointer(`${ptr}/${rmIdx}`);
        const rawRelName = rm["relationship"];
        const relHit = findRelationshipOnConceptOrSupertypes(conceptId, rawRelName);
        if (!relHit) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "MAP_UNRESOLVED_CONCEPT_OR_REL",
            message: `Referent mapping relationship "${rawRelName}" is not declared on concept "${conceptId}".`,
            remediation: "Reference an identifying relationship declared on the target concept.",
            location: rmLoc
          });
          return;
        }
        edges.push({
          id: `edge:${ownerMapNodeId}->RESOLVES_REFERENT->${relHit.relNode.id}@${ptr}/${rmIdx}`,
          type: "RESOLVES_REFERENT",
          layer: "logical",
          origin: "declared",
          source: ownerMapNodeId,
          target: relHit.relNode.id,
          label: rawRelName,
          metadata: {
            mappingKind,
            mappingPath: `${ptr}/${rmIdx}`,
            relationshipId: relHit.relNode.id,
            relationshipName: rawRelName,
            conceptId,
            rolePosition: 1,
            isDraftUnbacked,
            expression: typeof rm["expression"] === "string" ? rm["expression"] : null,
            referentMappings: Array.isArray(rm["referent_mappings"])
              ? rm["referent_mappings"]
              : []
          },
          provenance: rmLoc
        });
        if (typeof rm["expression"] === "string") {
          validateMappingExpression(rm["expression"], rmLoc, ownerMapNodeId, {
            mappingKind: "referent_mapping",
            relationshipId: relHit.relNode.id,
            relationshipName: rawRelName,
            rolePosition: 1,
            isDraftUnbacked,
            mappingPath: `${ptr}/${rmIdx}`
          });
        }
        const role1 = relHit.relNode.roles?.[1];
        if (Array.isArray(rm["referent_mappings"]) && role1) {
          walkReferentMappings(
            role1.conceptId,
            rm["referent_mappings"],
            `${ptr}/${rmIdx}/referent_mappings`,
            ownerMapNodeId,
            mappingKind
          );
        }
      });
    };

    conceptMappingsArr.forEach((cm, cmIdx) => {
      if (!isRecord(cm) || typeof cm["concept"] !== "string") return;
      const cmPtr = `${pointerPrefix}/concept_mappings/${cmIdx}`;
      const cmLoc = parsed.locatePointer(cmPtr);
      const targetConceptId = resolveConceptRef(targetOntologyName, cm["concept"]);
      if (!targetConceptId) {
        diagnostics.push({
          severity: "error",
          stage: "semantic",
          ruleId: "MAP_UNRESOLVED_CONCEPT_OR_REL",
          message: `Concept mapping targets undeclared concept "${cm["concept"]}".`,
          remediation: `Ensure concept "${cm["concept"]}" exists in ontology "${targetOntologyName}".`,
          location: cmLoc
        });
        return;
      }

      const cmNodeId = `${mappingNodeId}::cm:${cm["concept"]}:${cmIdx}`;
      const objectMappings = Array.isArray(cm["object_mappings"]) ? cm["object_mappings"] : [];
      const linkMappings = Array.isArray(cm["link_mappings"]) ? cm["link_mappings"] : [];
      const targetConcept = conceptNodeById.get(targetConceptId);
      const mappingNode = nodeById.get(mappingNodeId);
      addNode({
        id: cmNodeId,
        kind: "concept_mapping",
        layer: "logical",
        qualifiedName: `${mappingNodeId}.${cm["concept"]}`,
        localName: cm["concept"],
        label: `Mapping → ${cm["concept"]}`,
        attributes: {
          mappingId: mappingNodeId,
          mappingIndex: cmIdx,
          targetConceptId,
          targetConceptName: cm["concept"],
          isDraftUnbacked: mappingNode?.attributes?.["isDraftUnbacked"] === true,
          objectMappings,
          linkMappings
        },
        provenance: cmLoc
      });
      edges.push({
        id: `edge:${cmNodeId}->MAPS_CONCEPT_TO_DATASET->${targetConceptId}`,
        type: "MAPS_CONCEPT_TO_DATASET",
        layer: "logical",
        origin: "declared",
        source: cmNodeId,
        target: targetConceptId,
        label: "maps_concept",
        metadata: {
          mappingId: mappingNodeId,
          mappingIndex: cmIdx,
          targetConceptId,
          isDraftUnbacked: mappingNode?.attributes?.["isDraftUnbacked"] === true
        },
        provenance: cmLoc
      });

      if (objectMappings.length > 0) {
        objectMappings.forEach((om, omIdx) => {
          if (!isRecord(om)) return;
          const omPtr = `${cmPtr}/object_mappings/${omIdx}`;
          const omLoc = parsed.locatePointer(omPtr);
          const referentMappings = Array.isArray(om["referent_mappings"])
            ? om["referent_mappings"]
            : [];
          if (
            typeof om["expression"] === "string" &&
            targetConcept?.conceptType === "EntityType" &&
            referentMappings.length === 0
          ) {
            const identifyBy = Array.isArray(targetConcept.attributes?.["identifyBy"])
              ? targetConcept.attributes["identifyBy"].filter(
                  (entry): entry is string => typeof entry === "string"
                )
              : [];
            const identifyingRelationship =
              identifyBy.length === 1
                ? findRelationshipOnConceptOrSupertypes(targetConceptId, identifyBy[0]!)
                : null;
            const identifiedValueType =
              identifyingRelationship?.relNode.roles?.[1]?.conceptId
                ? conceptNodeById.get(identifyingRelationship.relNode.roles[1].conceptId)
                    ?.conceptType === "ValueType"
                : false;
            if (!identifiedValueType) {
              diagnostics.push({
                severity: "error",
                stage: "semantic",
                ruleId: "MAP_ENTITY_REQUIRES_REFERENT",
                message: `EntityType mapping "${cm["concept"]}" uses a direct expression but has no single ValueType identify_by relationship.`,
                remediation:
                  "Use referent_mappings for compound or entity-valued identifiers; direct expressions are limited to simple ValueType identifiers.",
                location: omLoc
              });
            }
          }
          if (typeof om["expression"] === "string") {
            validateMappingExpression(om["expression"], omLoc, cmNodeId, {
              mappingKind: "object_mapping",
              mappingPath: omPtr,
              targetConceptId
            });
          }
          if (referentMappings.length > 0) {
            walkReferentMappings(
              targetConceptId,
              referentMappings,
              `${omPtr}/referent_mappings`,
              cmNodeId,
              "object_mapping"
            );
          }
        });
      }

      interface LinkMappingFrame {
        id: string;
        objectMapping: Record<string, unknown> | null;
        mappingPath: string;
        depth: number;
      }

      const walkLinkTree = (
        linkArr: unknown[],
        depth: number,
        ptr: string,
        parentMappingNodeId: string,
        ancestry: LinkMappingFrame[]
      ): void => {
        linkArr.forEach((lm, lmIdx) => {
          if (!isRecord(lm)) return;
          const lmPtr = `${ptr}/${lmIdx}`;
          const lmLoc = parsed.locatePointer(lmPtr);
          const lmNodeId = `${cmNodeId}::lm:${lmPtr}`;
          const children = Array.isArray(lm["children"]) ? lm["children"] : [];
          const childIds = children.map(
            (_, childIdx) => `${cmNodeId}::lm:${lmPtr}/children/${childIdx}`
          );
          const objectMapping = isRecord(lm["object_mapping"]) ? lm["object_mapping"] : null;
          const relationshipName =
            typeof lm["relationship"] === "string" ? lm["relationship"] : null;
          const relationship = relationshipName
            ? findRelationshipOnConceptOrSupertypes(targetConceptId, relationshipName)
            : null;
          const relationshipId = relationship?.relNode.id ?? null;
          const frame: LinkMappingFrame = {
            id: lmNodeId,
            objectMapping,
            mappingPath: lmPtr,
            depth
          };

          addNode({
            id: lmNodeId,
            kind: "link_mapping_node",
            layer: "logical",
            qualifiedName: relationshipName
              ? `${cm["concept"]}.${relationshipName}`
              : `${cm["concept"]}.link_mapping.${depth}.${lmIdx}`,
            localName: relationshipName ?? `role_${depth}`,
            label: relationshipName
              ? `LinkMap → ${relationshipName}`
              : `LinkMap role ${depth}`,
            attributes: {
              conceptMappingId: cmNodeId,
              targetConceptId,
              mappingPath: lmPtr,
              parentMappingNodeId,
              childMappingNodeIds: childIds,
              treeDepth: depth,
              relationshipName,
              relationshipId,
              objectMapping,
              roleBindings: [],
              roleTupleComplete: false,
              isDraftUnbacked
            },
            provenance: lmLoc
          });

          if (objectMapping) {
            const om = objectMapping;
            const omConceptId =
              typeof om["concept"] === "string"
                ? (resolveConceptRef(targetOntologyName, om["concept"]) ?? targetConceptId)
                : targetConceptId;
            if (typeof om["expression"] === "string") {
              validateMappingExpression(om["expression"], lmLoc, lmNodeId, {
                mappingKind: "link_object_mapping",
                mappingPath: `${lmPtr}/object_mapping`,
                treeDepth: depth,
                rolePosition: depth - 1,
                relationshipId
              });
            }
            if (Array.isArray(om["referent_mappings"])) {
              walkReferentMappings(
                omConceptId,
                om["referent_mappings"],
                `${lmPtr}/object_mapping/referent_mappings`,
                lmNodeId,
                "link_object_mapping"
              );
            }
          }

          if (relationshipName) {
            const rName = relationshipName;
            const relHit = relationship;
            if (!relHit) {
              diagnostics.push({
                severity: "error",
                stage: "semantic",
                ruleId: "MAP_UNRESOLVED_CONCEPT_OR_REL",
                message: `Link mapping references undeclared relationship "${rName}" on "${cm["concept"]}".`,
                remediation: `Declare relationship "${rName}" on "${cm["concept"]}" or fix the name.`,
                location: lmLoc
              });
            } else if (relHit.arity !== depth) {
              diagnostics.push({
                severity: "error",
                stage: "semantic",
                ruleId: "MAP_LINK_ARITY_MISMATCH",
                message: `Link mapping for "${cm["concept"]}.${rName}" is at tree depth ${depth}, but relationship "${rName}" has arity ${relHit.arity}.`,
                remediation: `Place "${rName}" at tree level ${relHit.arity} matching its ${relHit.arity} role(s).`,
                location: lmLoc
              });
            } else {
              const roleFrames = [...ancestry, frame];
              const roleBindings = relHit.relNode.roles?.map((role, roleIndex) => {
                const sourceFrame = roleFrames[roleIndex];
                const roleMapping = sourceFrame?.objectMapping ?? null;
                return {
                  position: role.position,
                  conceptId: role.conceptId,
                  roleName: role.roleName,
                  mappingNodeId: sourceFrame?.id ?? null,
                  mappingPath: sourceFrame?.mappingPath ?? null,
                  objectMapping: roleMapping,
                  expression:
                    roleMapping && typeof roleMapping["expression"] === "string"
                      ? roleMapping["expression"]
                      : null,
                  referentMappings:
                    roleMapping && Array.isArray(roleMapping["referent_mappings"])
                      ? roleMapping["referent_mappings"]
                      : [],
                  provenance: sourceFrame
                    ? parsed.locatePointer(`${sourceFrame.mappingPath}/object_mapping`)
                    : null
                };
              }) ?? [];
              const roleTupleComplete =
                roleBindings.length === relHit.arity &&
                roleBindings.every((binding) => binding.objectMapping !== null);
              const mappedLinkNode = nodeById.get(lmNodeId);
              if (mappedLinkNode) {
                mappedLinkNode.attributes = {
                  ...mappedLinkNode.attributes,
                  relationshipId: relHit.relNode.id,
                  roleBindings,
                  roleTupleComplete,
                  arity: relHit.arity
                };
              }
              edges.push({
                id: `edge:${lmNodeId}->MAPS_RELATIONSHIP_ROLE->${relHit.relNode.id}`,
                type: "MAPS_RELATIONSHIP_ROLE",
                layer: "logical",
                origin: "declared",
                source: lmNodeId,
                target: relHit.relNode.id,
                label: `roles ${roleBindings.map((binding) => binding.position).join(", ")}`,
                metadata: {
                  relationshipId: relHit.relNode.id,
                  relationshipName: rName,
                  mappingPath: lmPtr,
                  treeDepth: depth,
                  arity: relHit.arity,
                  roleBindings,
                  roleTupleComplete,
                  isDraftUnbacked
                },
                provenance: lmLoc
              });
            }
          }

          if (children.length > 0) {
            walkLinkTree(
              children,
              depth + 1,
              `${lmPtr}/children`,
              lmNodeId,
              [...ancestry, frame]
            );
          }
        });
      };

      if (linkMappings.length > 0) {
        walkLinkTree(linkMappings, 1, `${cmPtr}/link_mappings`, cmNodeId, []);
      }
    });
  };

  const handleMappingDocuments = (): void => {
    // Ingest embedded ontology mappings and standalone mapping documents.
    for (const { parsed, docMeta } of parsedDocs) {
      if (docMeta.detectedKind === "ossie_ontology" && isRecord(parsed.value)) {
        const ontName = typeof parsed.value["name"] === "string" ? parsed.value["name"] : parsed.name;
        const embArr = Array.isArray(parsed.value["ontology_mappings"])
          ? parsed.value["ontology_mappings"]
          : [];
        embArr.forEach((emb, embIdx) => {
          if (!isRecord(emb)) return;
          const mapName = typeof emb["name"] === "string" ? emb["name"] : `${ontName}_map_${embIdx}`;
          const mapId = `mapping:${mapName}`;
          let pairedSmName: string | null = null;
          if (isRecord(emb["semantic_model"])) {
            ingestSemanticModelObject(
              emb["semantic_model"],
              parsed,
              `/ontology_mappings/${embIdx}/semantic_model`
            );
            pairedSmName =
              typeof emb["semantic_model"]["name"] === "string"
                ? emb["semantic_model"]["name"]
                : null;
          }
          addNode({
            id: mapId,
            kind: "ontology_mapping",
            layer: "logical",
            qualifiedName: mapName,
            localName: mapName,
            label: mapName,
            attributes: {
              isEmbeddedDeprecated: true,
              isDraftUnbacked: false,
              ontologyName: ontName,
              semanticModelName: pairedSmName,
              ontologyRef: { name: ontName },
              semanticModelRef: pairedSmName ? { name: pairedSmName } : null,
              description: emb["description"] ?? null,
              rawMapping: emb,
              conceptMappings: Array.isArray(emb["concept_mappings"])
                ? emb["concept_mappings"]
                : []
            },
            provenance: parsed.locatePointer(`/ontology_mappings/${embIdx}`)
          });
          if (Array.isArray(emb["concept_mappings"])) {
            ingestConceptMappings(
              mapId,
              ontName,
              pairedSmName,
              emb["concept_mappings"],
              parsed,
              `/ontology_mappings/${embIdx}`
            );
          }
        });
      } else if (docMeta.detectedKind === "ossie_mapping" && isRecord(parsed.value)) {
        const mVal = parsed.value;
        const mapName = typeof mVal["name"] === "string" ? mVal["name"] : parsed.name;
        const mapId = `mapping:${mapName}`;
        const ontRef = isRecord(mVal["ontology_ref"]) ? mVal["ontology_ref"] : {};
        const smRef = isRecord(mVal["semantic_model_ref"]) ? mVal["semantic_model_ref"] : null;

        const declaredOntName = typeof ontRef["name"] === "string" ? ontRef["name"] : null;
        let pathResolvedOntName: string | null = null;
        let ontologyPathTargetExists = false;
        if (typeof ontRef["iri"] === "string" && !/^[a-z]+:/i.test(ontRef["iri"])) {
          const targetPath = resolveRelativePath(docMeta.relativePath, ontRef["iri"]);
          const byPath = ontologyMetaByPath.get(targetPath);
          if (byPath) {
            pathResolvedOntName = byPath.name;
            ontologyPathTargetExists = true;
          }
        }
        const ontologyNameMismatch =
          declaredOntName !== null &&
          pathResolvedOntName !== null &&
          declaredOntName !== pathResolvedOntName;
        const resolvedOntName = pathResolvedOntName ?? declaredOntName ?? "";

        if (ontologyNameMismatch) {
          diagnostics.push({
            severity: "error",
            stage: "semantic",
            ruleId: "MAP_UNRESOLVED_DOCUMENT_REF",
            message: `Mapping "${mapName}" declares ontology name "${declaredOntName}" but its ontology_ref.iri resolves to "${pathResolvedOntName}".`,
            remediation:
              "Make ontology_ref.name and ontology_ref.iri identify the same imported ontology.",
            location: parsed.locatePointer("/ontology_ref")
          });
        } else if (!ontologyMetaByName.has(resolvedOntName)) {
          diagnostics.push({
            severity: "warning",
            stage: "semantic",
            ruleId: "MAP_UNRESOLVED_DOCUMENT_REF",
            message: `Mapping "${mapName}" references ontology "${resolvedOntName}" which is not loaded in the workspace.`,
            remediation: "Import the referenced ontology document alongside this mapping.",
            location: parsed.locatePointer("/ontology_ref")
          });
        } else if (
          typeof ontRef["iri"] === "string" &&
          !/^[a-z]+:/i.test(ontRef["iri"]) &&
          !ontologyPathTargetExists
        ) {
          diagnostics.push({
            severity: "warning",
            stage: "semantic",
            ruleId: "MAP_UNRESOLVED_DOCUMENT_REF",
            message: `Mapping "${mapName}" resolves ontology "${resolvedOntName}" by name, but relative ontology_ref.iri "${ontRef["iri"]}" does not resolve to an imported document.`,
            remediation: "Correct ontology_ref.iri or import the referenced ontology document.",
            location: parsed.locatePointer("/ontology_ref/iri")
          });
        }

        let resolvedSmName: string | null = null;
        let semanticModelNameMismatch = false;
        let semanticModelPathTargetExists = false;
        if (smRef) {
          const declaredSmName = typeof smRef["name"] === "string" ? smRef["name"] : null;
          let pathResolvedSmName: string | null = null;
          if (typeof smRef["iri"] === "string" && !/^[a-z]+:/i.test(smRef["iri"])) {
            const targetSmPath = resolveRelativePath(docMeta.relativePath, smRef["iri"]);
            const byPath = semanticModelByPath.get(targetSmPath);
            if (byPath) {
              pathResolvedSmName = byPath;
              semanticModelPathTargetExists = true;
            }
          }
          semanticModelNameMismatch =
            declaredSmName !== null &&
            pathResolvedSmName !== null &&
            declaredSmName !== pathResolvedSmName;
          resolvedSmName = pathResolvedSmName ?? declaredSmName;
          if (semanticModelNameMismatch) {
            diagnostics.push({
              severity: "error",
              stage: "semantic",
              ruleId: "MAP_UNRESOLVED_DOCUMENT_REF",
              message: `Mapping "${mapName}" declares semantic model name "${declaredSmName}" but its semantic_model_ref.iri resolves to "${pathResolvedSmName}".`,
              remediation:
                "Make semantic_model_ref.name and semantic_model_ref.iri identify the same imported semantic model.",
              location: parsed.locatePointer("/semantic_model_ref")
            });
          }
          if (!resolvedSmName || !semanticModelByName.has(resolvedSmName)) {
            if (!semanticModelNameMismatch) {
              diagnostics.push({
                severity: "warning",
                stage: "semantic",
                ruleId: "MAP_UNRESOLVED_DOCUMENT_REF",
                message: `Mapping "${mapName}" references semantic model "${resolvedSmName ?? ""}" which is not loaded in the workspace.`,
                remediation: "Import the referenced semantic model document alongside this mapping.",
                location: parsed.locatePointer("/semantic_model_ref")
              });
            }
            resolvedSmName = null;
          } else if (
            typeof smRef["iri"] === "string" &&
            !/^[a-z]+:/i.test(smRef["iri"]) &&
            !semanticModelPathTargetExists
          ) {
            diagnostics.push({
              severity: "warning",
              stage: "semantic",
              ruleId: "MAP_UNRESOLVED_DOCUMENT_REF",
              message: `Mapping "${mapName}" resolves semantic model "${resolvedSmName}" by name, but relative semantic_model_ref.iri "${smRef["iri"]}" does not resolve to an imported document.`,
              remediation: "Correct semantic_model_ref.iri or import the referenced semantic model.",
              location: parsed.locatePointer("/semantic_model_ref/iri")
            });
          }
        }

        addNode({
          id: mapId,
          kind: "ontology_mapping",
          layer: "logical",
          qualifiedName: mapName,
          localName: mapName,
          label: mapName,
          definition: typeof mVal["description"] === "string" ? mVal["description"] : null,
          attributes: {
            isEmbeddedDeprecated: false,
            isDraftUnbacked: smRef === null,
            ontologyName: resolvedOntName,
            semanticModelName: resolvedSmName,
            ontologyRefStatus: ontologyNameMismatch
              ? "path_name_mismatch"
              : ontologyMetaByName.has(resolvedOntName)
                ? pathResolvedOntName
                  ? "resolved_by_path"
                  : "resolved_by_name"
                : "unresolved",
            semanticModelRefStatus: !smRef
              ? "draft_unbacked"
              : semanticModelNameMismatch
                ? "path_name_mismatch"
                : resolvedSmName
                  ? semanticModelPathTargetExists
                    ? "resolved_by_path"
                    : "resolved_by_name"
                  : "unresolved",
            ontologyRef: ontRef,
            semanticModelRef: smRef,
            description: mVal["description"] ?? null,
            rawMapping: mVal,
            conceptMappings: Array.isArray(mVal["concept_mappings"])
              ? mVal["concept_mappings"]
              : []
          },
          provenance: parsed.locatePointer("/")
        });

        if (Array.isArray(mVal["concept_mappings"]) && ontologyMetaByName.has(resolvedOntName)) {
          ingestConceptMappings(
            mapId,
            resolvedOntName,
            resolvedSmName,
            mVal["concept_mappings"],
            parsed,
            ""
          );
        }
      }
    }
  };
  handleMappingDocuments();

  const handleCompanionGovernanceDocuments = (): void => {
    // Ingest companion governance and contract artifacts.
    for (const { parsed, docMeta } of parsedDocs) {
      const val = parsed.value;
      if (docMeta.detectedKind === "companion_glossary" && isRecord(val) && Array.isArray(val["terms"])) {
        const seenNormTerms = new Set<string>();
        val["terms"].forEach((t, idx) => {
          if (!isRecord(t) || typeof t["term"] !== "string" || typeof t["concept"] !== "string") return;
          const tLoc = parsed.locatePointer(`/terms/${idx}`);
          const norm = t["term"].trim().toLowerCase().replace(/\s+/g, " ");
          if (seenNormTerms.has(norm)) {
            diagnostics.push({
              severity: "error",
              stage: "companion",
              ruleId: "CMP_GLOSSARY_DUPLICATE_TERM",
              message: `Duplicate glossary term "${t["term"]}".`,
              remediation: "Keep one preferred term per semantic target and put aliases in synonyms.",
              location: tLoc
            });
          }
          seenNormTerms.add(norm);

          const cId = conceptAliasMap.get(t["concept"]);
          const relName = typeof t["relationship"] === "string" ? t["relationship"] : null;
          const targetId =
            cId && relName
              ? (relationshipByConceptAndName.get(`${cId}::${relName}`)?.relNode.id ?? null)
              : (cId ?? null);

          if (!targetId) {
            diagnostics.push({
              severity: "error",
              stage: "companion",
              ruleId: "CMP_UNRESOLVED_TARGET",
              message: `Glossary term "${t["term"]}" targets unresolved ${relName ? `${t["concept"]}.${relName}` : t["concept"]}.`,
              remediation: "Point the glossary term at a published concept (and optional relationship).",
              location: tLoc
            });
            return;
          }

          const syns = Array.isArray(t["synonyms"])
            ? t["synonyms"].filter((s): s is string => typeof s === "string")
            : [];
          const termNodeId = `glossary:${t["concept"]}${relName ? `.${relName}` : ""}::${idx}`;

          // Enrich target concept with preferred label & synonyms when concept-level
          if (!relName && cId) {
            const cNode = conceptNodeById.get(cId);
            if (cNode) {
              cNode.label = t["term"];
              cNode.synonyms = [...new Set([...(cNode.synonyms ?? []), ...syns])];
              cNode.attributes = {
                ...(cNode.attributes ?? {}),
                glossaryDefinition: t["definition"]
              };
            }
          }

          addNode({
            id: termNodeId,
            kind: "glossary_term",
            layer: "companion",
            qualifiedName: relName ? `${t["concept"]}.${relName}` : t["concept"],
            localName: t["term"],
            label: t["term"],
            definition: typeof t["definition"] === "string" ? t["definition"] : null,
            synonyms: syns,
            attributes: {
              concept: t["concept"],
              relationship: relName,
              status: t["status"] ?? null
            },
            provenance: tLoc
          });
          edges.push({
            id: `edge:${termNodeId}->DESIGNATES_TERM->${targetId}`,
            type: "DESIGNATES_TERM",
            layer: "companion",
            origin: "declared",
            source: termNodeId,
            target: targetId,
            label: "designates",
            provenance: tLoc
          });
        });
      } else if (
        docMeta.detectedKind === "companion_vocabularies" &&
        isRecord(val) &&
        Array.isArray(val["vocabularies"])
      ) {
        val["vocabularies"].forEach((voc, vIdx) => {
          if (!isRecord(voc) || typeof voc["id"] !== "string") return;
          const vLoc = parsed.locatePointer(`/vocabularies/${vIdx}`);
          const vocNodeId = `vocab:${voc["id"]}`;
          addNode({
            id: vocNodeId,
            kind: "vocabulary",
            layer: "companion",
            qualifiedName: voc["id"],
            localName: voc["id"],
            label: voc["id"],
            attributes: { exhaustive: Boolean(voc["exhaustive"]) },
            provenance: vLoc
          });
          const targets = Array.isArray(voc["targets"]) ? voc["targets"] : [];
          targets.forEach((tgt) => {
            if (!isRecord(tgt) || typeof tgt["concept"] !== "string") return;
            const cId = conceptAliasMap.get(tgt["concept"]);
            const relName = typeof tgt["relationship"] === "string" ? tgt["relationship"] : null;
            const targetId =
              cId && relName
                ? (relationshipByConceptAndName.get(`${cId}::${relName}`)?.relNode.id ?? null)
                : (cId ?? null);
            if (targetId) {
              edges.push({
                id: `edge:${vocNodeId}->GOVERNS_VOCABULARY->${targetId}`,
                type: "GOVERNS_VOCABULARY",
                layer: "companion",
                origin: "declared",
                source: vocNodeId,
                target: targetId,
                label: "governs",
                provenance: vLoc
              });
            }
          });
          const vals = Array.isArray(voc["values"]) ? voc["values"] : [];
          vals.forEach((vv, vvIdx) => {
            if (!isRecord(vv) || typeof vv["value"] !== "string") return;
            const vvId = `vocabval:${voc["id"]}::${vv["value"]}`;
            const vvLoc = parsed.locatePointer(`/vocabularies/${vIdx}/values/${vvIdx}`);
            addNode({
              id: vvId,
              kind: "vocabulary_value",
              layer: "companion",
              qualifiedName: `${voc["id"]}.${vv["value"]}`,
              localName: vv["value"],
              label: vv["value"],
              definition: typeof vv["definition"] === "string" ? vv["definition"] : null,
              provenance: vvLoc
            });
            edges.push({
              id: `edge:${vocNodeId}->VOCABULARY_HAS_VALUE->${vvId}`,
              type: "VOCABULARY_HAS_VALUE",
              layer: "companion",
              origin: "declared",
              source: vocNodeId,
              target: vvId,
              label: "value",
              provenance: vvLoc
            });
          });
        });
      } else if (docMeta.detectedKind === "companion_profile" && isRecord(val)) {
        const pId = typeof val["profile_id"] === "string" ? val["profile_id"] : parsed.name;
        const profNodeId = `profile:${pId}`;
        const normalizedAnnotations: Record<string, unknown>[] = [];
        const anns = Array.isArray(val["annotations"]) ? val["annotations"] : [];
        anns.forEach((ann, aIdx) => {
          if (!isRecord(ann) || typeof ann["concept"] !== "string") return;
          const aLoc = parsed.locatePointer(`/annotations/${aIdx}`);
          const cId = conceptAliasMap.get(ann["concept"]);
          const relName = typeof ann["relationship"] === "string" ? ann["relationship"] : null;
          const targetNodeId =
            cId && relName
              ? (relationshipByConceptAndName.get(`${cId}::${relName}`)?.relNode.id ?? null)
              : (cId ?? null);
          if (targetNodeId) {
            normalizedAnnotations.push({
              targetNodeId,
              concept: ann["concept"],
              relationship: relName,
              localDefinition: ann["local_definition"],
              labels: ann["labels"] ?? {},
              localTerms: ann["local_terms"] ?? {}
            });
            edges.push({
              id: `edge:${profNodeId}->ANNOTATES_PROFILE->${targetNodeId}@${aIdx}`,
              type: "ANNOTATES_PROFILE",
              layer: "companion",
              origin: "declared",
              source: profNodeId,
              target: targetNodeId,
              label: `profile:${pId}`,
              provenance: aLoc
            });
          }
        });
        addNode({
          id: profNodeId,
          kind: "profile",
          layer: "companion",
          qualifiedName: pId,
          localName: pId,
          label: `Profile: ${String(val["country_code"] ?? pId)}`,
          definition: typeof val["description"] === "string" ? val["description"] : null,
          attributes: {
            countryCode: val["country_code"] ?? null,
            annotations: normalizedAnnotations
          },
          provenance: parsed.locatePointer("/")
        });
      } else if (
        docMeta.detectedKind === "companion_derivations" &&
        isRecord(val) &&
        Array.isArray(val["derivations"])
      ) {
        const resolveDerivationTarget = (
          conceptName: string,
          relationshipName: string | null,
          targetLocation: SourceLocation
        ): { targetId: string | null; conceptId: string | null; relationshipId: string | null } => {
          const targetConceptId = conceptAliasMap.get(conceptName) ?? null;
          if (!targetConceptId) {
            diagnostics.push({
              severity: "error",
              stage: "companion",
              ruleId: "CMP_UNRESOLVED_TARGET",
              message: `Descriptive derivation target concept "${conceptName}" is not declared.`,
              remediation: "Import or reference a declared ontology concept.",
              location: targetLocation
            });
            return { targetId: null, conceptId: null, relationshipId: null };
          }
          if (!relationshipName) {
            return { targetId: targetConceptId, conceptId: targetConceptId, relationshipId: null };
          }
          const relationship = findRelationshipPath(targetConceptId, relationshipName);
          if (!relationship) {
            diagnostics.push({
              severity: "error",
              stage: "companion",
              ruleId: "CMP_UNRESOLVED_TARGET",
              message: `Descriptive derivation relationship "${relationshipName}" is not declared on "${conceptName}".`,
              remediation:
                "Reference a declared relationship on the input/output concept or correct the relationship name.",
              location: targetLocation
            });
            return { targetId: null, conceptId: targetConceptId, relationshipId: null };
          }
          return {
            targetId: relationship.relNode.id,
            conceptId: targetConceptId,
            relationshipId: relationship.relNode.id
          };
        };

        val["derivations"].forEach((drv, dIdx) => {
          if (!isRecord(drv) || typeof drv["id"] !== "string") return;
          const dLoc = parsed.locatePointer(`/derivations/${dIdx}`);
          const drvNodeId = `drv:${drv["id"]}`;
          const output = isRecord(drv["output"]) ? drv["output"] : null;
          const outputConcept =
            output && typeof output["concept"] === "string" ? output["concept"] : null;
          const outputRelationship =
            output && typeof output["relationship"] === "string" ? output["relationship"] : null;
          const resolvedOutput = outputConcept
            ? resolveDerivationTarget(
                outputConcept,
                outputRelationship,
                parsed.locatePointer(`/derivations/${dIdx}/output`)
              )
            : { targetId: null, conceptId: null, relationshipId: null };
          const rawInputs = Array.isArray(drv["inputs"]) ? drv["inputs"] : [];
          const resolvedInputs = rawInputs.map((input, iIdx) => {
            if (!isRecord(input) || typeof input["concept"] !== "string") {
              return {
                raw: input,
                role: null,
                conceptId: null,
                relationshipId: null,
                targetId: null,
                provenance: parsed.locatePointer(`/derivations/${dIdx}/inputs/${iIdx}`)
              };
            }
            const relationshipName =
              typeof input["relationship"] === "string" ? input["relationship"] : null;
            const resolved = resolveDerivationTarget(
              input["concept"],
              relationshipName,
              parsed.locatePointer(`/derivations/${dIdx}/inputs/${iIdx}`)
            );
            return {
              raw: input,
              role: typeof input["role"] === "string" ? input["role"] : null,
              conceptId: resolved.conceptId,
              relationshipId: resolved.relationshipId,
              targetId: resolved.targetId,
              provenance: parsed.locatePointer(`/derivations/${dIdx}/inputs/${iIdx}`)
            };
          });
          const status =
            typeof drv["status"] === "string"
              ? drv["status"]
              : typeof val["status"] === "string"
                ? val["status"]
                : "descriptive_non_executable";
          addNode({
            id: drvNodeId,
            kind: "descriptive_derivation",
            layer: "companion",
            qualifiedName: drv["id"],
            localName: drv["id"],
            label: typeof drv["name"] === "string" ? drv["name"] : drv["id"],
            definition:
              typeof drv["formula_description"] === "string" ? drv["formula_description"] : null,
            attributes: {
              status,
              executionClass: "descriptive_non_executable",
              portability: drv["portability"] ?? null,
              output: {
                raw: output,
                conceptId: resolvedOutput.conceptId,
                relationshipId: resolvedOutput.relationshipId,
                targetId: resolvedOutput.targetId,
                valueTypeOrEntity: output?.["value_type_or_entity"] ?? null
              },
              inputs: resolvedInputs,
              formulaDescription:
                typeof drv["formula_description"] === "string"
                  ? drv["formula_description"]
                  : null,
              unitAndScaleRules: drv["unit_and_scale_rules"] ?? [],
              conditionsAndGuards: drv["conditions_and_guards"] ?? [],
              sourceMethodRefs: drv["source_method_refs"] ?? [],
              declaredGrain: drv["grain"] ?? null,
              rawDerivation: drv
            },
            provenance: dLoc
          });
          if (resolvedOutput.targetId) {
            edges.push({
              id: `edge:${drvNodeId}->DESCRIBES_DERIVATION_OUTPUT->${resolvedOutput.targetId}`,
              type: "DESCRIBES_DERIVATION_OUTPUT",
              layer: "companion",
              origin: "declared",
              source: drvNodeId,
              target: resolvedOutput.targetId,
              label: "derives (descriptive)",
              metadata: {
                executionClass: "descriptive_non_executable",
                output: output,
                targetConceptId: resolvedOutput.conceptId,
                targetRelationshipId: resolvedOutput.relationshipId,
                valueTypeOrEntity: output?.["value_type_or_entity"] ?? null,
                portability: drv["portability"] ?? null
              },
              provenance: parsed.locatePointer(`/derivations/${dIdx}/output`)
            });
          }
          resolvedInputs.forEach((input, iIdx) => {
            if (!input.targetId) return;
            edges.push({
              id: `edge:${input.targetId}->DESCRIBES_DERIVATION_INPUT->${drvNodeId}@${iIdx}`,
              type: "DESCRIBES_DERIVATION_INPUT",
              layer: "companion",
              origin: "declared",
              source: input.targetId,
              target: drvNodeId,
              label: input.role ?? "input",
              metadata: {
                executionClass: "descriptive_non_executable",
                inputIndex: iIdx,
                role: input.role,
                rawInput: input.raw,
                targetConceptId: input.conceptId,
                targetRelationshipId: input.relationshipId
              },
              provenance: input.provenance
            });
          });
        });
      } else if (
        docMeta.detectedKind === "companion_business_rules" &&
        isRecord(val) &&
        Array.isArray(val["rules"])
      ) {
        val["rules"].forEach((rule, rIdx) => {
          if (!isRecord(rule) || typeof rule["id"] !== "string") return;
          const rLoc = parsed.locatePointer(`/rules/${rIdx}`);
          const ruleNodeId = `rule:${rule["id"]}`;
          addNode({
            id: ruleNodeId,
            kind: "business_rule",
            layer: "companion",
            qualifiedName: rule["id"],
            localName: rule["id"],
            label: rule["id"],
            definition: typeof rule["statement"] === "string" ? rule["statement"] : null,
            attributes: {
              ruleKind: rule["kind"] ?? null,
              severity: rule["severity"] ?? null,
              onViolation: rule["on_violation"] ?? null
            },
            provenance: rLoc
          });
          if (Array.isArray(rule["applies_to"])) {
            rule["applies_to"].forEach((tgt, tIdx) => {
              if (!isRecord(tgt) || typeof tgt["concept"] !== "string") return;
              const cId = conceptAliasMap.get(tgt["concept"]);
              const relName = typeof tgt["relationship"] === "string" ? tgt["relationship"] : null;
              const targetId =
                cId && relName
                  ? (relationshipByConceptAndName.get(`${cId}::${relName}`)?.relNode.id ?? cId)
                  : cId;
              if (targetId) {
                edges.push({
                  id: `edge:${ruleNodeId}->APPLIES_RULE->${targetId}@${tIdx}`,
                  type: "APPLIES_RULE",
                  layer: "companion",
                  origin: "declared",
                  source: ruleNodeId,
                  target: targetId,
                  label: "applies_to",
                  provenance: rLoc
                });
              }
            });
          }
        });
      } else if (
        docMeta.detectedKind === "companion_external_standards" &&
        isRecord(val) &&
        Array.isArray(val["standards"])
      ) {
        val["standards"].forEach((std, sIdx) => {
          if (!isRecord(std) || typeof std["id"] !== "string") return;
          const sLoc = parsed.locatePointer(`/standards/${sIdx}`);
          const stdNodeId = `std:${std["id"]}`;
          addNode({
            id: stdNodeId,
            kind: "external_standard",
            layer: "companion",
            qualifiedName: std["id"],
            localName: std["id"],
            label: typeof std["name"] === "string" ? std["name"] : std["id"],
            definition: typeof std["note"] === "string" ? std["note"] : null,
            attributes: {
              publisher: std["publisher"] ?? null,
              identifier: std["identifier"] ?? null,
              alignment: std["alignment"] ?? null
            },
            provenance: sLoc
          });
        });
      } else if (
        docMeta.detectedKind === "companion_reference_data" &&
        isRecord(val) &&
        Array.isArray(val["lists"])
      ) {
        const refDataId = String(val["reference_data_id"]);
        val["lists"].forEach((lst, lIdx) => {
          if (!isRecord(lst) || typeof lst["id"] !== "string") return;
          const lLoc = parsed.locatePointer(`/lists/${lIdx}`);
          const listNodeId = `reflist:${refDataId}::${lst["id"]}`;
          const parentObj = isRecord(lst["parent"]) ? lst["parent"] : null;
          addNode({
            id: listNodeId,
            kind: "reference_data_list",
            layer: "companion",
            qualifiedName: `${refDataId}.${lst["id"]}`,
            localName: lst["id"],
            label: lst["id"],
            definition: typeof lst["note"] === "string" ? lst["note"] : null,
            attributes: {
              countryCode: val["country_code"] ?? null,
              parentResolution: parentObj ? parentObj["resolution"] : "none",
              valuesCount: Array.isArray(lst["values"]) ? lst["values"].length : 0
            },
            provenance: lLoc
          });
          if (typeof lst["concept"] === "string") {
            const cId = conceptAliasMap.get(lst["concept"]);
            if (cId) {
              edges.push({
                id: `edge:${listNodeId}->RECOGNIZES_INSTANCES->${cId}`,
                type: "RECOGNIZES_INSTANCES",
                layer: "companion",
                origin: "declared",
                source: listNodeId,
                target: cId,
                label: "recognizes",
                provenance: lLoc
              });
            }
          }
        });
      } else if (docMeta.detectedKind === "companion_semantic_gaps" && Array.isArray(val)) {
        val.forEach((gap, gIdx) => {
          if (!isRecord(gap) || typeof gap["gap_id"] !== "string") return;
          const gLoc = parsed.locatePointer(`/${gIdx}`);
          const gapNodeId = `gap:${gap["gap_id"]}`;
          addNode({
            id: gapNodeId,
            kind: "semantic_gap",
            layer: "companion",
            qualifiedName: gap["gap_id"],
            localName: gap["gap_id"],
            label: gap["gap_id"],
            definition:
              typeof gap["observed_meaning"] === "string" ? gap["observed_meaning"] : null,
            attributes: {
              useCase: gap["use_case"] ?? null,
              reason: gap["reason"] ?? null,
              blocking: Boolean(gap["blocking"])
            },
            provenance: gLoc
          });
        });
      } else if (docMeta.detectedKind === "companion_field_status" && Array.isArray(val)) {
        const contractDirectory = docMeta.relativePath.split("/").slice(0, -1).join("/");
        const contractKey = contractDirectory.split("/").at(-1) || "default-contract";
        const contractIdentity = contractDirectory || "default-contract";
        const contractNodeId = `contract:${contractIdentity}`;
        if (!nodeById.has(contractNodeId)) {
          addNode({
            id: contractNodeId,
            kind: "use_case_contract",
            layer: "companion",
            qualifiedName: contractKey,
            localName: contractKey,
            label: `Contract: ${contractKey}`,
            definition: `Downstream/source correspondence contract package (${contractKey}).`,
            provenance: parsed.locatePointer("/")
          });
        }
        val.forEach((entry, eIdx) => {
          if (!isRecord(entry) || typeof entry["source_field"] !== "string") return;
          const eLoc = parsed.locatePointer(`/${eIdx}`);
          const sourceName = typeof entry["source"] === "string" ? entry["source"] : null;
          const conceptName = typeof entry["concept"] === "string" ? entry["concept"] : null;
          const relationshipName =
            typeof entry["relationship"] === "string" ? entry["relationship"] : null;
          const targetConceptId = conceptName ? conceptAliasMap.get(conceptName) ?? null : null;
          const targetRelationship = targetConceptId && relationshipName
            ? findRelationshipPath(targetConceptId, relationshipName)
            : null;
          const targetNodeId = targetRelationship?.relNode.id ?? targetConceptId;
          const disposition = typeof entry["status"] === "string" ? entry["status"] : null;
          const sfId = `fstatus:${contractIdentity}::${docMeta.relativePath}::${sourceName ?? "unspecified"}.${entry["source_field"]}#${eIdx}`;
          addNode({
            id: sfId,
            kind: "source_field_status",
            layer: "physical",
            qualifiedName: sourceName
              ? `${sourceName}.${entry["source_field"]}`
              : entry["source_field"],
            localName: entry["source_field"],
            label: entry["source_field"],
            definition: typeof entry["notes"] === "string" ? entry["notes"] : null,
            attributes: {
              source: sourceName,
              sourceField: entry["source_field"],
              disposition,
              targetConcept: conceptName,
              targetConceptId,
              targetRelationship: relationshipName,
              targetRelationshipId: targetRelationship?.relNode.id ?? null,
              notes: entry["notes"] ?? null,
              rawLedgerEntry: entry
            },
            provenance: eLoc
          });
          edges.push({
            id: `edge:${contractNodeId}->BINDS_CONTRACT->${sfId}`,
            type: "BINDS_CONTRACT",
            layer: "companion",
            origin: "declared",
            source: contractNodeId,
            target: sfId,
            label: disposition ?? "status not declared",
            metadata: { disposition, source: sourceName },
            provenance: eLoc
          });
          if (targetNodeId) {
            edges.push({
              id: `edge:${sfId}->CORRESPONDS_SOURCE_FIELD->${targetNodeId}`,
              type: "CORRESPONDS_SOURCE_FIELD",
              layer: "companion",
              origin: "declared",
              source: sfId,
              target: targetNodeId,
              label: disposition ?? "corresponds",
              metadata: {
                disposition,
                source: sourceName,
                sourceField: entry["source_field"],
                targetConceptId,
                targetRelationshipId: targetRelationship?.relNode.id ?? null
              },
              provenance: eLoc
            });
          }
        });
      } else if (docMeta.detectedKind === "companion_vocabulary_status" && Array.isArray(val)) {
        const contractDirectory = docMeta.relativePath.split("/").slice(0, -1).join("/");
        const contractKey = contractDirectory.split("/").at(-1) || "default-contract";
        const contractIdentity = contractDirectory || "default-contract";
        const contractNodeId = `contract:${contractIdentity}`;
        if (!nodeById.has(contractNodeId)) {
          addNode({
            id: contractNodeId,
            kind: "use_case_contract",
            layer: "companion",
            qualifiedName: contractKey,
            localName: contractKey,
            label: `Contract: ${contractKey}`,
            definition: `Downstream/source correspondence contract package (${contractKey}).`,
            provenance: parsed.locatePointer("/")
          });
        }
        val.forEach((vs, vIdx) => {
          if (!isRecord(vs) || typeof vs["source_vocabulary"] !== "string") return;
          const vLoc = parsed.locatePointer(`/${vIdx}`);
          const vsId = `vstatus:${contractIdentity}::${docMeta.relativePath}::${vs["source_vocabulary"]}`;
          addNode({
            id: vsId,
            kind: "source_vocabulary_status",
            layer: "companion",
            qualifiedName: vs["source_vocabulary"],
            localName: vs["source_vocabulary"],
            label: vs["source_vocabulary"],
            definition: typeof vs["notes"] === "string" ? vs["notes"] : null,
            attributes: {
              status: vs["status"],
              vocabulary: vs["vocabulary"] ?? null
            },
            provenance: vLoc
          });
          edges.push({
            id: `edge:${contractNodeId}->BINDS_CONTRACT->${vsId}`,
            type: "BINDS_CONTRACT",
            layer: "companion",
            origin: "declared",
            source: contractNodeId,
            target: vsId,
            label: String(vs["status"]),
            provenance: vLoc
          });
          if (typeof vs["vocabulary"] === "string") {
            const vocTarget = `vocab:${vs["vocabulary"]}`;
            if (nodeById.has(vocTarget)) {
              edges.push({
                id: `edge:${vsId}->CORRESPONDS_VOCABULARY->${vocTarget}`,
                type: "CORRESPONDS_VOCABULARY",
                layer: "companion",
                origin: "declared",
                source: vsId,
                target: vocTarget,
                label: String(vs["status"]),
                provenance: vLoc
              });
            }
          }
        });
      } else if (
        docMeta.detectedKind === "companion_viewpoints" &&
        isRecord(val) &&
        (Array.isArray(val["viewpoints"]) || isRecord(val["viewpoints"]))
      ) {
        const viewpoints = val["viewpoints"];
        const resolveViewMember = (ref:string) => {
          const byId = nodeById.get(ref);
          const matches = byId
            ? [byId]
            : (nodesByQualifiedName.get(ref) ?? []).filter(
                (node) => node.kind === "concept" || node.kind === "ontology_relationship"
              );
          return matches.length === 1 ? matches[0]!.id : undefined;
        };
        Object.entries(viewpoints).forEach(([key, vp]) => {
          if (!isRecord(vp)) return;
          const vpId = typeof vp["id"] === "string" ? vp["id"] : Array.isArray(viewpoints) ? null : key;
          if (!vpId) return;
          const vpPath = `/viewpoints/${key.replaceAll("~","~0").replaceAll("/","~1")}`;
          const vpLoc = parsed.locatePointer(vpPath);
          const vpNodeId = `viewpoint:${vpId}`;
          const included = Array.isArray(vp["include"])
            ? vp["include"].filter((x): x is string => typeof x === "string")
            : [];
          addNode({
            id: vpNodeId,
            kind: "curated_viewpoint",
            layer: "companion",
            qualifiedName: vpId,
            localName: vpId,
            label: typeof vp["label"] === "string" ? vp["label"] : vpId,
            definition: typeof vp["caption"] === "string" ? vp["caption"] : null,
            attributes: {
              focus: vp["focus"] ?? null,
              include: included,
              routes: vp["routes"] ?? null,
              positions: vp["positions"] ?? null
            },
            provenance: vpLoc
          });
          for (const [memberIndex, inc] of included.entries()) {
            const cId = resolveViewMember(inc);
            if (cId) {
              edges.push({
                id: `edge:${vpNodeId}->INCLUDES_IN_VIEWPOINT->${cId}`,
                type: "INCLUDES_IN_VIEWPOINT",
                layer: "companion",
                origin: "declared",
                source: vpNodeId,
                target: cId,
                label: "includes",
                provenance: parsed.locatePointer(`${vpPath}/include/${memberIndex}`)
              });
            } else diagnostics.push({severity:"error", stage:"companion", ruleId:"CMP_UNRESOLVED_TARGET", message:`Unresolved viewpoint member: ${inc}`,
              remediation:"Use a declared, unambiguous concept or relationship ID.", location:parsed.locatePointer(`${vpPath}/include/${memberIndex}`)});
          }
          if (typeof vp["focus"] === "string" && !resolveViewMember(vp["focus"])) diagnostics.push({severity:"error", stage:"companion",
            ruleId:"CMP_UNRESOLVED_TARGET", message:`Unresolved viewpoint focus: ${vp["focus"]}`, remediation:"Choose a declared focal concept.", location:parsed.locatePointer(`${vpPath}/focus`)});
        });
      }
    }
  };
  handleCompanionGovernanceDocuments();

  annotateLineageCycles(nodes, edges);
  retainSourceEvidence(nodes, parsedDocs.map(d => d.parsed), diagnostics);
  return {
    schemaVersion: "2.0.0",
    workspaceId: options.workspaceId ?? "workspace:local",
    ossieVersionsDetected: [...ossieVersions].sort(),
    documents,
    nodes,
    edges,
    diagnostics
  };
}
