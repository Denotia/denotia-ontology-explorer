import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode
} from "react";
import {
  enrichCompanionEvidence,
  GraphLookup,
  type CanonicalEdge,
  type CanonicalGraph,
  type CanonicalNode,
  type CompanionEnrichment,
  type CompanionRawRecord,
  type CompanionUnknownField,
  type Provenance
} from "@denotia/core";
import { getConceptRelationshipGroups, hierarchyClosure } from "./relationship-inspector.js";
import { QualifiedText } from "./qualified-text.js";
import { SourceDisclosure, type SourceExcerptRequest } from "./source-disclosure.js";

export type CompanionSection =
  | "profiles"
  | "vocabularies-glossary"
  | "rules"
  | "standards"
  | "reference-data"
  | "gaps";

export interface ConceptDetailProps {
  readonly section?: string;
  readonly graph: CanonicalGraph;
  readonly evidence?: CompanionEnrichment;
  readonly conceptId: string;
  readonly includeInherited?: boolean;
  readonly profileId?: string | null;
  /** Receives canonical node IDs so the host can use URL/worker navigation. */
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
  readonly onRequestSourceExcerpt?: (
    request: CompanionSourceExcerptRequest
  ) => Promise<string | null>;
}

export interface CompanionPanelProps {
  readonly graph: CanonicalGraph;
  readonly evidence?: CompanionEnrichment;
  readonly selectedConceptId?: string | null;
  /** Current companion item from the route, if the host controls selection. */
  readonly selectedItemId?: string | null;
  readonly profileId?: string | null;
  readonly initialSection?: CompanionSection;
  readonly selectedSection?: CompanionSection;
  readonly onSectionChange?: (section: CompanionSection) => void;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
  readonly onRequestSourceExcerpt?: (
    request: CompanionSourceExcerptRequest
  ) => Promise<string | null>;
}

export type CompanionSourceExcerptRequest = SourceExcerptRequest;

const SourceExcerptContext =
  createContext<CompanionPanelProps["onRequestSourceExcerpt"]>(undefined);

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "Not declared";
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function StringAssertions({
  title,
  value
}: {
  readonly title: string;
  readonly value: unknown;
}): ReactElement | null {
  if (value === null || value === undefined || value === "") return null;
  const values = Array.isArray(value) ? value : [value];
  return (
    <section className="ose-def-box">
      <h4>{title}</h4>
      {values.map((entry, index) => (
        <p key={`${title}:${index}`}>{displayValue(entry)}</p>
      ))}
    </section>
  );
}

function ProvenanceDetails({
  graph,
  provenance,
  label = "Source provenance"
}: {
  readonly graph: CanonicalGraph;
  readonly provenance: Provenance;
  readonly label?: string;
}): ReactElement {
  const requestSourceExcerpt = useContext(SourceExcerptContext);
  return <SourceDisclosure graph={graph} provenance={provenance} label={label}
    onRequestSourceExcerpt={requestSourceExcerpt}/>;
}

function NodeLink({
  graph,
  nodeId,
  onNavigate,
  children
}: {
  readonly graph: CanonicalGraph;
  readonly nodeId: string;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
  readonly children?: ReactNode;
}): ReactElement | null {
  const node = GraphLookup.for(graph).nodes.get(nodeId);
  if (!node) return null;
  const label = children ?? node.qualifiedName ?? node.label;
  if (!onNavigate) {
    return (
      <span data-canonical-node-id={node.id}>
        {label} <code>({node.id})</code>
      </span>
    );
  }
  return (
    <button
      type="button"
      className="ose-link-btn"
      data-canonical-node-id={node.id}
      onClick={() => onNavigate(node.id)}
    >
      {label}
    </button>
  );
}

function RelatedNodeList({
  title,
  graph,
  nodes,
  onNavigate
}: {
  readonly title: string;
  readonly graph: CanonicalGraph;
  readonly nodes: readonly CanonicalNode[];
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
}): ReactElement {
  return (
    <section className="ose-def-box">
      <h4>{title}</h4>
      {nodes.length === 0 ? (
        <p>None declared.</p>
      ) : (
        <ul>
          {nodes.map((node) => (
            <li key={node.id}>
              <NodeLink graph={graph} nodeId={node.id} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EdgeRelatedNodes({
  graph,
  edges,
  nodeById,
  onNavigate,
  linkSide = "source"
}: {
  readonly graph: CanonicalGraph;
  readonly edges: readonly CanonicalEdge[];
  readonly nodeById: ReadonlyMap<string, CanonicalNode>;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
  readonly linkSide?: "source" | "target";
}): ReactElement {
  return (
    <ul>
      {edges.map((edge) => {
        const nodeId = linkSide === "target" ? edge.target : edge.source;
        const node = nodeById.get(nodeId);
        if (!node) return null;
        return (
          <li key={edge.id}>
            <NodeLink graph={graph} nodeId={nodeId} onNavigate={onNavigate} />
            <ProvenanceDetails graph={graph} provenance={edge.provenance} />
          </li>
        );
      })}
    </ul>
  );
}

function ProfileSupplement({
  graph,
  lookup,
  edge,
  profile,
  onNavigate
}: {
  readonly graph: CanonicalGraph;
  readonly lookup: GraphLookup;
  readonly edge: CanonicalEdge;
  readonly profile: CanonicalNode;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
}): ReactElement {
  const annotationItems = Array.isArray(profile.attributes?.["annotations"])
    ? profile.attributes["annotations"].filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null && !Array.isArray(item)
      )
    : [];
  const annotationIndex = provenanceAnnotationIndex(edge.provenance.origin === "source" ? edge.provenance.path : "");
  const indexedAnnotation = annotationIndex === null ? undefined : annotationItems[annotationIndex];
  const annotation = indexedAnnotation?.["targetNodeId"] === edge.target
    ? indexedAnnotation
    : annotationItems.find((item) => item["targetNodeId"] === edge.target);
  const labels =
    typeof annotation?.["labels"] === "object" &&
    annotation["labels"] !== null &&
    !Array.isArray(annotation["labels"])
      ? (annotation["labels"] as Record<string, unknown>)
      : {};
  const localTerms =
    typeof annotation?.["localTerms"] === "object" &&
    annotation["localTerms"] !== null &&
    !Array.isArray(annotation["localTerms"])
      ? (annotation["localTerms"] as Record<string, unknown>)
      : {};
  const target = lookup.nodes.get(edge.target);

  return (
    <article className="ose-relationship-card">
      <h4>
        Jurisdiction Supplement — {profile.qualifiedName ?? profile.label}
      </h4>
      <p>This supplement does not override the base ontology definition.</p>
      {target && (
        <p>
          <strong>Target:</strong>{" "}
          <NodeLink graph={graph} nodeId={target.id} onNavigate={onNavigate} />
        </p>
      )}
      <StringAssertions title="Profile local_definition" value={annotation?.["localDefinition"]} />
      <StringAssertions title="Profile labels" value={labels} />
      <StringAssertions title="Profile local_terms" value={localTerms} />
      <ProvenanceDetails graph={graph} provenance={edge.provenance} label="Profile annotation source" />
    </article>
  );
}

function provenanceAnnotationIndex(path: string): number | null {
  const match = /(?:^|\/)annotations\/(\d+)$/.exec(path);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isSafeInteger(index) ? index : null;
}

function ConceptRelationshipCard({
  graph,
  relationship,
  onNavigate
}: {
  readonly graph: CanonicalGraph;
  readonly relationship: CanonicalNode;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
}): ReactElement {
  const roles = [...(relationship.roles ?? [])].sort((a, b) => a.position - b.position);
  const arity =
    typeof relationship.attributes?.["arity"] === "number"
      ? relationship.attributes["arity"]
      : roles.length;
  return (
    <article className="ose-relationship-card">
      <h4>{relationship.qualifiedName ?? relationship.label}</h4>
      <p>
        {arity === 1 ? "Unary flag" : arity === 2 ? "Binary" : `${arity}-ary`} · Multiplicity:{" "}
        {relationship.multiplicity ?? "Unconstrained set semantics"}
      </p>
      <ol className="ose-role-boxes" aria-label="Ordered ORM roles">
        {roles.map((role) => (
          <li key={`${relationship.id}:${role.position}`} data-unique-role={
            relationship.multiplicity === "OneToOne" || (relationship.multiplicity === "ManyToOne" && role.position < roles.length - 1)}>
            Role {role.position}
            {role.roleName ? ` [${role.roleName}]` : ""}
            {": "}
            <NodeLink graph={graph} nodeId={role.conceptId} onNavigate={onNavigate} />
          </li>
        ))}
      </ol>
      {relationship.multiplicity === "ManyToOne" && <p>Uniqueness: the preceding role tuple determines the final role.</p>}
      {relationship.multiplicity === "OneToOne" && <p>Uniqueness in both directions.</p>}
      <StringAssertions title="Relationship description" value={relationship.definition} />
      <StringAssertions
        title="Relationship requires"
        value={relationship.attributes?.["requires"]}
      />
      <ProvenanceDetails graph={graph} provenance={relationship.provenance} />
    </article>
  );
}

export function ConceptDetail({
  graph,
  section,
  evidence,
  conceptId,
  includeInherited = false,
  profileId,
  onNavigate,
  onRequestSourceExcerpt
}: ConceptDetailProps): ReactElement {
  const lookup = GraphLookup.for(graph);
  const concept = lookup.nodes.get(conceptId);
  const [roleBoxes,setRoleBoxes] = useState(false);
  const model = useMemo(() => {
    if (concept?.kind !== "concept") return null;
    const hierarchy = { ancestors:hierarchyClosure(lookup,concept.id,"parents"), descendants:hierarchyClosure(lookup,concept.id,"children") };
    const relationships = getConceptRelationshipGroups(graph, concept.id);
    const nodesById = lookup.nodes;
    const relationshipScope = new Set([
      concept.id,
      ...(includeInherited ? hierarchy.ancestors.map((node) => node.id) : []),
      ...relationships.declared.map((node) => node.id),
      ...(includeInherited ? relationships.inherited.map((node) => node.id) : [])
    ]);
    const targeted = [...relationshipScope].flatMap(id => (lookup.adjacent.get(id) ?? []).filter(e => e.target === id));
    const profileEdges = targeted.filter(
      (edge) =>
        edge.type === "ANNOTATES_PROFILE" &&
        edge.target !== "" &&
        relationshipScope.has(edge.target) &&
        (!profileId || nodesById.get(edge.source)?.qualifiedName === profileId)
    );
    const glossaryEdges = targeted.filter(
      (edge) => edge.type === "DESIGNATES_TERM" && relationshipScope.has(edge.target)
    );
    const rules = targeted.filter(
      (edge) => edge.type === "APPLIES_RULE" && relationshipScope.has(edge.target)
    );
    const vocabularies = targeted.filter(
      (edge) => edge.type === "GOVERNS_VOCABULARY" && relationshipScope.has(edge.target)
    );
    const inheritedConstraints = hierarchy.ancestors.flatMap((ancestor) => {
      const required = ancestor.attributes?.["requires"];
      return Array.isArray(required)
        ? required.map((value, index) => ({
            source: ancestor,
            value,
            key: `${ancestor.id}:requires:${index}`
          }))
        : [];
    });
    const identityOwners = includeInherited ? [concept, ...hierarchy.ancestors] : [concept];
    const identityRelationships: { relationship: CanonicalNode; inherited: boolean }[] = [];
    const identityIds = new Set<string>();
    for (const owner of identityOwners) {
      const identifyBy = Array.isArray(owner.attributes?.["identifyBy"])
        ? owner.attributes["identifyBy"]
        : [];
      for (const value of identifyBy) {
        const name = String(value);
        const relationship = lookup.owned.get(owner.id)?.find(
          (node) =>
            node.kind === "ontology_relationship" &&
            node.attributes?.["ownerConceptId"] === owner.id &&
            (node.localName === name || node.qualifiedName === name)
        );
        if (relationship && !identityIds.has(relationship.id)) {
          identityIds.add(relationship.id);
          identityRelationships.push({
            relationship,
            inherited: owner.id !== concept.id
          });
        }
      }
    }
    const companionEvidence = evidence ?? enrichCompanionEvidence(graph);
    const standardTargets = companionEvidence.records.filter(
      (record) =>
        record.kind === "external_standard_target" &&
        record.targetNodeId !== null &&
        relationshipScope.has(record.targetNodeId)
    );
    const referenceLists = companionEvidence.records.filter(
      (record) =>
        record.kind === "reference_data_list" &&
        record.targetNodeId !== null &&
        relationshipScope.has(record.targetNodeId)
    );
    const semanticGaps = companionEvidence.records.filter(
      (record) =>
        record.kind === "semantic_gap" &&
        record.targetNodeId !== null &&
        relationshipScope.has(record.targetNodeId)
    );
    return {
      hierarchy,
      relationships,
      nodesById,
      profileEdges,
      glossaryEdges,
      rules,
      vocabularies,
      inheritedConstraints,
      identityRelationships,
      standardTargets,
      referenceLists,
      semanticGaps
    };
  }, [graph, lookup, concept, profileId, evidence, includeInherited]);

  if (!concept || !model) {
    return <p role="status">No concept declaration is available for this identifier.</p>;
  }

  const aiContext =
    typeof concept.attributes?.["aiContext"] === "object" &&
    concept.attributes["aiContext"] !== null &&
    !Array.isArray(concept.attributes["aiContext"])
      ? (concept.attributes["aiContext"] as Record<string, unknown>)
      : {};
  const glossaryDefinitions = (lookup.kinds.get("glossary_term") ?? []).filter(
    (node) =>
      node.kind === "glossary_term" &&
      node.attributes?.["concept"] === concept.qualifiedName &&
      !node.attributes?.["relationship"]
  );
  const glossaryDefinition =
    concept.attributes?.["glossaryDefinition"] ??
    glossaryDefinitions.find((node) => node.definition)?.definition;
  const annotations = concept.annotations ?? {};
  const extensions = concept.extensions ?? {};
  const shows = (...tabs:string[]) => !section || tabs.includes(section);

  return (
    <SourceExcerptContext.Provider value={onRequestSourceExcerpt}>
    <section className="ose-concept-detail" aria-labelledby="concept-detail-heading">
      <header>
        <h2 id="concept-detail-heading">{concept.label}</h2>
        <p>
          <code>{concept.qualifiedName ?? concept.id}</code>
          {" · "}
          {concept.conceptType ?? concept.kind}
        </p>
        <p>
          <strong>Domain / ontology:</strong> {concept.domainId ?? String(concept.attributes?.["ontologyName"] ?? "Not declared")}
        </p>
        {concept.iri && (
          <p>
            <strong>IRI:</strong> <code>{concept.iri.raw}</code>
            {concept.iri.expanded && (
              <>
                {" · expanded: "}
                <code>{concept.iri.expanded}</code>
              </>
            )}
          </p>
        )}
      </header>

      {shows("overview") && <section aria-labelledby="concept-base-heading">
        <h3 id="concept-base-heading">Base Ontology Semantics</h3>
        <section className="ose-def-box">
          <h4>Ossie description</h4>
          <p data-testid="concept-base-description">
            <QualifiedText graph={graph} navigate={onNavigate} text={concept.definition?.trim() ? concept.definition : "No definition declared"}/>
          </p>
          <ProvenanceDetails graph={graph} provenance={concept.provenance} label="Concept declaration source" />
        </section>
        {glossaryDefinition !== undefined && glossaryDefinition !== null && (
          <section className="ose-def-box">
            <h4>Glossary definition (separate assertion)</h4>
            <p>{displayValue(glossaryDefinition)}</p>
            {glossaryDefinitions.map((term) => (
              <div key={term.id}>
                <p>
                  Preferred term: <strong>{term.label}</strong>
                </p>
                <StringAssertions title="Glossary synonyms" value={term.synonyms} />
                <StringAssertions
                  title="Declared glossary status (not approval)"
                  value={term.attributes?.["status"]}
                />
                <ProvenanceDetails graph={graph} provenance={term.provenance} />
              </div>
            ))}
          </section>
        )}
        {concept.synonyms && concept.synonyms.length > 0 && (
          <StringAssertions title="Declared synonyms" value={concept.synonyms} />
        )}
        <StringAssertions title="ai_context.instructions" value={aiContext["instructions"]} />
        <StringAssertions title="ai_context.examples" value={aiContext["examples"]} />
        <StringAssertions title="ai_context.synonyms" value={aiContext["synonyms"]} />
        <StringAssertions
          title="Declared requires"
          value={concept.attributes?.["requires"]}
        />
        <section className="ose-def-box">
          <h4>Preferred identifier relationships (identify_by)</h4>
          {model.identityRelationships.length === 0 ? (
            <p>None declared.</p>
          ) : (
            <ul>
              {model.identityRelationships.map(({ relationship, inherited }) => (
                <li key={relationship.id}>
                  {inherited ? "Inherited from supertype: " : "Declared: "}
                  <NodeLink
                    graph={graph}
                    nodeId={relationship.id}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>}

      {shows("relationships","rules") && <section aria-labelledby="concept-hierarchy-heading">
        <h3 id="concept-hierarchy-heading">ORM / Inheritance Closure</h3>
        <RelatedNodeList
          title="Supertypes (transitive extends closure)"
          graph={graph}
          nodes={model.hierarchy.ancestors}
          onNavigate={onNavigate}
        />
        <RelatedNodeList
          title="Subtypes (transitive extends closure)"
          graph={graph}
          nodes={model.hierarchy.descendants}
          onNavigate={onNavigate}
        />
        {includeInherited && <section className="ose-def-box">
          <h4>Inherited requires</h4>
          {model.inheritedConstraints.length === 0 ? (
            <p>No inherited constraints declared.</p>
          ) : (
            <ul>
              {model.inheritedConstraints.map(({ source, value, key }) => (
                <li key={key}>
                  {displayValue(value)} — from{" "}
                  <NodeLink graph={graph} nodeId={source.id} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          )}
        </section>}
      </section>}

      {shows("relationships") && <section aria-labelledby="concept-relations-heading">
        <h3 id="concept-relations-heading">Relationship Closure</h3>
        <RelatedNodeList
          title="Declared Relationships (First Role)"
          graph={graph}
          nodes={model.relationships.declared}
          onNavigate={onNavigate}
        />
        <button type="button" aria-pressed={roleBoxes} onClick={() => setRoleBoxes(!roleBoxes)}>ORM role-box notation</button>
        {roleBoxes && model.relationships.declared.map((relationship) => (
          <ConceptRelationshipCard
            key={relationship.id}
            graph={graph}
            relationship={relationship}
            onNavigate={onNavigate}
          />
        ))}
        <RelatedNodeList
          title="Inherited Relationships"
          graph={graph}
          nodes={includeInherited ? model.relationships.inherited : []}
          onNavigate={onNavigate}
        />
        {roleBoxes && includeInherited && model.relationships.inherited.map((relationship) => (
          <ConceptRelationshipCard
            key={`inherited:${relationship.id}`}
            graph={graph}
            relationship={relationship}
            onNavigate={onNavigate}
          />
        ))}
        <section className="ose-def-box">
          <h4>Incoming role participations</h4>
          {model.relationships.incoming.length === 0 ? (
            <p>None declared.</p>
          ) : (
            <ul>
              {model.relationships.incoming.map(({ relationship, role }) => (
                <li key={`${relationship.id}:${role.position}`}>
                  Role {role.position}
                  {role.roleName ? ` [${role.roleName}]` : ""} in{" "}
                  <NodeLink
                    graph={graph}
                    nodeId={relationship.id}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>}

      {shows("vocab") && <section aria-labelledby="concept-profile-heading">
        <h3 id="concept-profile-heading">Profile Supplements</h3>
        <p>Profile assertions supplement, and never replace, the base ontology meaning.</p>
        {model.profileEdges.length === 0 ? (
          <p>No profile supplement applies to this concept.</p>
        ) : (
          model.profileEdges.map((edge) => {
            const profile = model.nodesById.get(edge.source);
            return profile ? (
              <ProfileSupplement
                key={edge.id}
                graph={graph}
                lookup={lookup}
                edge={edge}
                profile={profile}
                onNavigate={onNavigate}
              />
            ) : null;
          })
        )}
      </section>}

      {shows("rules","vocab","source") && <section aria-labelledby="concept-crosslinks-heading">
        <h3 id="concept-crosslinks-heading">Qualified Companion Crosslinks</h3>
        {shows("vocab") && <><CrosslinkSection
          title="Glossary terms"
          graph={graph}
          edges={model.glossaryEdges}
          nodeById={model.nodesById}
          onNavigate={onNavigate}
        />
        <CrosslinkSection
          title="Governing vocabularies"
          graph={graph}
          edges={model.vocabularies}
          nodeById={model.nodesById}
          onNavigate={onNavigate}
        /></>}
        {shows("rules") && <><StringAssertions title="Declared requires" value={concept.attributes?.["requires"]}/><CrosslinkSection
          title="Applicable business rules"
          graph={graph}
          edges={model.rules}
          nodeById={model.nodesById}
          onNavigate={onNavigate}
        />
        <section className="ose-def-box">
          <h4>Aligned external standards</h4>
          {model.standardTargets.length === 0 ? (
            <p>None declared for this concept or its relationship closure.</p>
          ) : (
            model.standardTargets.map((record, index) => (
              <RawRecord
                key={`standard:${record.nodeId}:${record.provenance.path}:${index}`}
                graph={graph}
                lookup={lookup}
                record={record}
                onNavigate={onNavigate}
              />
            ))
          )}
        </section></>}
        {shows("vocab") && <section className="ose-def-box">
          <h4>Recognized reference data</h4>
          {model.referenceLists.length === 0 ? (
            <p>None declared for this concept or its relationship closure.</p>
          ) : (
            model.referenceLists.map((record, index) => (
              <RawRecord
                key={`reference:${record.nodeId}:${index}`}
                graph={graph}
                lookup={lookup}
                record={record}
                onNavigate={onNavigate}
              />
            ))
          )}
        </section>}
        {shows("rules") && <section className="ose-def-box">
          <h4>Semantic gaps</h4>
          {model.semanticGaps.length === 0 ? (
            <p>No semantic gaps are resolved to this concept.</p>
          ) : (
            model.semanticGaps.map((record, index) => (
              <RawRecord
                key={`gap:${record.nodeId}:${index}`}
                graph={graph}
                lookup={lookup}
                record={record}
                onNavigate={onNavigate}
              />
            ))
          )}
        </section>}
        {shows("source") && Object.keys(annotations).length > 0 && (
          <section className="ose-def-box">
            <h4>Annotations &amp; IRIs</h4>
            <dl>{Object.keys(annotations).map(key => {
              const prov = concept.provenance;
              const base = prov.origin === "source" ? graph.documents.find(d => d.id === prov.documentId)?.prefixes : undefined;
              const colon = key.indexOf(":");
              const prefix = colon > 0 ? base?.[key.slice(0,colon)] : undefined;
              return prefix ? <div key={key}><dt>{key}</dt><dd>{prefix + key.slice(colon + 1)}</dd></div> : null;
            })}</dl>
            <pre>
              <code>{displayValue({ iri: concept.iri, annotations })}</code>
            </pre>
          </section>
        )}
        {shows("source") && Object.keys(extensions).length > 0 && (
          <section className="ose-def-box">
            <h4>Unknown concept keys (read-only)</h4>
            <pre>
              <code>{displayValue(extensions)}</code>
            </pre>
            <ProvenanceDetails
              graph={graph}
              provenance={concept.provenance}
              label="Unknown keys source"
            />
          </section>
        )}
      </section>}
    </section>
    </SourceExcerptContext.Provider>
  );
}

function CrosslinkSection({
  title,
  graph,
  edges,
  nodeById,
  onNavigate,
  linkSide = "source"
}: {
  readonly title: string;
  readonly graph: CanonicalGraph;
  readonly edges: readonly CanonicalEdge[];
  readonly nodeById: ReadonlyMap<string, CanonicalNode>;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
  readonly linkSide?: "source" | "target";
}): ReactElement {
  return (
    <section className="ose-def-box">
      <h4>{title}</h4>
      {edges.length === 0 ? (
        <p>None declared.</p>
      ) : (
        <EdgeRelatedNodes
          graph={graph}
          edges={edges}
          nodeById={nodeById}
          onNavigate={onNavigate}
          linkSide={linkSide}
        />
      )}
    </section>
  );
}

function CompanionCard({
  graph,
  lookup,
  node,
  records,
  unknownFields,
  onNavigate,
  onSelectItem
}: {
  readonly graph: CanonicalGraph;
  readonly lookup: GraphLookup;
  readonly node: CanonicalNode;
  readonly records: readonly CompanionRawRecord[];
  readonly unknownFields: readonly CompanionUnknownField[];
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
  readonly onSelectItem: (nodeId: string) => void;
}): ReactElement {
  const attributes = node.attributes ?? {};
  const relatedEdges = lookup.adjacent.get(node.id) ?? [];
  const recordForNode = records;
  const unknownForNode = unknownFields;
  const nodeById = lookup.nodes;

  return (
    <article className="ose-relationship-card" data-companion-node-id={node.id}>
      <h3>
        <button type="button" onClick={() => onSelectItem(node.id)}>
          Open item details: {node.label}
        </button>
      </h3>
      {node.qualifiedName && <p><code>{node.qualifiedName}</code></p>}
      {node.definition ? (
        <p>{node.kind === "business_rule" && <strong>Rule statement: </strong>}<QualifiedText graph={graph} text={node.definition} navigate={onNavigate}/></p>
      ) : (
        <p>No definition declared</p>
      )}

      {node.kind === "profile" && (
        <>
          <p>
            <strong>Profile ID:</strong> {node.qualifiedName ?? node.localName}
            {" · "}
            <strong>Country:</strong> {displayValue(attributes["countryCode"])}
          </p>
          {recordForNode
            .filter((record) => record.kind === "profile_annotation")
            .map((record, index) => (
              <ProfileRawRecord
                key={`${node.id}:annotation:${index}`}
                graph={graph}
                lookup={lookup}
                record={record}
                onNavigate={onNavigate}
              />
            ))}
          {recordForNode
            .filter(
              (record) =>
                record.kind === "profile_vocabulary" || record.kind === "profile_value_term"
            )
            .map((record, index) => (
              <RawRecord
                key={`${node.id}:profile-term:${index}`}
                graph={graph}
                lookup={lookup}
                record={record}
                onNavigate={onNavigate}
              />
            ))}
        </>
      )}

      {node.kind === "vocabulary" && (
        <>
          <p>
            <strong>Exhaustive:</strong> {attributes["exhaustive"] === true ? "Yes" : "No"}
          </p>
          {attributes["exhaustive"] !== true && (
            <p role="note">Non-exhaustive open set: absence from this catalogue is not exclusion.</p>
          )}
          <CrosslinkSection
            title="Governed concepts / relationships"
            graph={graph}
            edges={relatedEdges.filter(
              (edge) => edge.type === "GOVERNS_VOCABULARY" && edge.source === node.id
            )}
            nodeById={nodeById}
            onNavigate={onNavigate}
            linkSide="target"
          />
          <ul>
            {relatedEdges
              .filter((edge) => edge.type === "VOCABULARY_HAS_VALUE")
              .map((edge) => {
                const value = nodeById.get(edge.target);
                return value ? (
                  <li key={value.id}>
                    <button type="button" onClick={() => onSelectItem(value.id)}>
                      {value.label}
                    </button>
                    {value.definition && <span> — {value.definition}</span>}
                    <ProvenanceDetails graph={graph} provenance={value.provenance} />
                  </li>
                ) : null;
              })}
          </ul>
        </>
      )}

      {node.kind === "vocabulary_value" && (
        <section className="ose-def-box">
          <h4>Vocabulary value</h4>
          {relatedEdges
            .filter(
              (edge) => edge.type === "VOCABULARY_HAS_VALUE" && edge.target === node.id
            )
            .map((edge) => (
              <p key={edge.id}>
                <strong>Vocabulary:</strong>{" "}
                <NodeLink graph={graph} nodeId={edge.source} onNavigate={onNavigate} />
              </p>
            ))}
          <StringAssertions title="Value definition" value={node.definition} />
        </section>
      )}
      {node.kind === "glossary_term" && (
        <>
          <StringAssertions title="Glossary synonyms" value={node.synonyms} />
          <StringAssertions
            title="Declared status (not approval)"
            value={attributes["status"]}
          />
          <CrosslinkSection
            title="Designated concept / relationship"
            graph={graph}
            edges={relatedEdges.filter((edge) => edge.type === "DESIGNATES_TERM")}
            nodeById={nodeById}
            onNavigate={onNavigate}
            linkSide="target"
          />
        </>
      )}

      {node.kind === "business_rule" && (
        <>
          <p>
            <strong>Origin classification:</strong> {displayValue(attributes["ruleKind"])}
            {" · "}
            <strong>Severity:</strong> {displayValue(attributes["severity"])}
          </p>
          <StringAssertions title="on_violation" value={attributes["onViolation"]} />
          <CrosslinkSection
            title="Applies to"
            graph={graph}
            edges={relatedEdges.filter((edge) => edge.type === "APPLIES_RULE")}
            nodeById={nodeById}
            onNavigate={onNavigate}
            linkSide="target"
          />
        </>
      )}

      {node.kind === "external_standard" && (
        <>
          <p>
            <strong>Alignment:</strong> {displayValue(attributes["alignment"])}
          </p>
          {recordForNode.map((record, index) => (
            <RawRecord
              key={`${node.id}:target:${index}`}
              graph={graph}
              lookup={lookup}
              record={record}
              onNavigate={onNavigate}
            />
          ))}
        </>
      )}

      {node.kind === "reference_data_list" && (
        <>
          <p>
            <strong>Parent resolution:</strong> {displayValue(attributes["parentResolution"])}
          </p>
          {recordForNode.map((record, index) => (
            <RawRecord
              key={`${node.id}:reference:${index}`}
              graph={graph}
              lookup={lookup}
              record={record}
              onNavigate={onNavigate}
            />
          ))}
          {attributes["parentResolution"] === "unresolved" && (
            <p role="note">
              Non-inference warning: parent values are unresolved; do not infer a parent from a
              reference-data label.
            </p>
          )}
        </>
      )}

      {node.kind === "semantic_gap" && (
        <>
          <p>
            <strong>Blocking:</strong> {attributes["blocking"] === true ? "Yes" : "No"}
          </p>
          {recordForNode.map((record, index) => (
            <RawRecord
              key={`${node.id}:gap:${index}`}
              graph={graph}
              lookup={lookup}
              record={record}
              onNavigate={onNavigate}
            />
          ))}
        </>
      )}

      {unknownForNode.length > 0 && (
        <section className="ose-def-box">
          <h4>Unknown keys (read-only)</h4>
          {unknownForNode.map((field) => (
            <div key={`${field.ownerPath}:${field.key}`}>
              <p>
                <code>{field.ownerPath}{field.ownerPath === "/" ? "" : "/"}{field.key}</code>
                {" = "}
                <code>{displayValue(field.value)}</code>
              </p>
              <ProvenanceDetails
                graph={graph}
                provenance={field.provenance}
                label="Unknown key source"
              />
            </div>
          ))}
        </section>
      )}

      <ProvenanceDetails graph={graph} provenance={node.provenance} />
    </article>
  );
}

function ProfileRawRecord({
  graph,
  lookup,
  record,
  onNavigate
}: {
  readonly graph: CanonicalGraph;
  readonly lookup: GraphLookup;
  readonly record: CompanionRawRecord;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
}): ReactElement {
  const target = record.targetNodeId ? lookup.nodes.get(record.targetNodeId) : null;
  const fields = record.data;
  return (
    <section className="ose-def-box">
      <h4>Profile annotation</h4>
      <p>
        <strong>Target:</strong>{" "}
        {target ? (
          <NodeLink graph={graph} nodeId={target.id} onNavigate={onNavigate} />
        ) : (
          record.targetReference ?? "Unresolved profile target"
        )}
      </p>
      <StringAssertions title="local_definition" value={fields["local_definition"]} />
      <StringAssertions title="labels" value={fields["labels"]} />
      <StringAssertions title="local_terms" value={fields["local_terms"]} />
      <ProvenanceDetails graph={graph} provenance={record.provenance} />
    </section>
  );
}

function RawRecord({
  graph,
  lookup,
  record,
  onNavigate
}: {
  readonly graph: CanonicalGraph;
  readonly lookup: GraphLookup;
  readonly record: CompanionRawRecord;
  readonly onNavigate?: ((nodeId: string) => void) | undefined;
}): ReactElement {
  const target = record.targetNodeId ? lookup.nodes.get(record.targetNodeId) : null;
  return (
    <section className="ose-def-box">
      <h4>{record.kind.replaceAll("_", " ")}</h4>
      {target ? (
        <p>
          <strong>Target:</strong>{" "}
          <NodeLink graph={graph} nodeId={target.id} onNavigate={onNavigate} />
        </p>
      ) : record.targetReference ? (
        <p>
          <strong>Target reference (unresolved):</strong> {record.targetReference}
        </p>
      ) : null}
      <pre>
        <code>{displayValue(record.data)}</code>
      </pre>
      <ProvenanceDetails graph={graph} provenance={record.provenance} />
    </section>
  );
}

const SECTIONS: readonly { readonly id: CompanionSection; readonly label: string }[] = [
  { id: "profiles", label: "Profiles" },
  { id: "vocabularies-glossary", label: "Vocabularies & Glossary" },
  { id: "rules", label: "Rules" },
  { id: "standards", label: "Standards" },
  { id: "reference-data", label: "Reference Data" },
  { id: "gaps", label: "Semantic Gaps" }
];

export function CompanionPanel({
  graph,
  evidence,
  selectedConceptId = null,
  selectedItemId,
  profileId = null,
  initialSection = "profiles",
  selectedSection,
  onSectionChange,
  onNavigate,
  onRequestSourceExcerpt
}: CompanionPanelProps): ReactElement {
  const [localSection, setLocalSection] = useState<CompanionSection>(initialSection);
  const [inventory,setInventory] = useState("grouped");
  const [inventoryPage,setInventoryPage] = useState(0);
  const [descending,setDescending] = useState(false);
  const section = selectedSection ?? localSection;
  const [localSelectedItemId, setLocalSelectedItemId] = useState<string | null>(null);
  const enrichment = useMemo(
    () => evidence ?? enrichCompanionEvidence(graph),
    [graph, evidence]
  );
  const selectedCompanionItemId =
    selectedItemId === undefined ? localSelectedItemId : selectedItemId;
  const selectCompanionItem = (nodeId: string): void => {
    setLocalSelectedItemId(nodeId);
    onNavigate?.(nodeId);
  };
  const selectSection = (nextSection: CompanionSection): void => {
    setLocalSection(nextSection);
    onSectionChange?.(nextSection);
  };
  const records = enrichment.records;
  const unknownFields = enrichment.unknownFields;
  const lookup = useMemo(() => GraphLookup.for(graph), [graph]);

  const sectionKinds: Readonly<Record<CompanionSection, readonly string[]>> = {
    profiles: ["profile"],
    "vocabularies-glossary": ["vocabulary", "vocabulary_value", "glossary_term"],
    rules: ["business_rule"],
    standards: ["external_standard"],
    "reference-data": ["reference_data_list"],
    gaps: ["semantic_gap"]
  };
  const visibleNodes = useMemo(() => graph.nodes
    .filter((node) => sectionKinds[section].includes(node.kind))
    .filter((node) => section !== "profiles" || !profileId ||
      node.qualifiedName === profileId || node.localName === profileId)
    .sort((a, b) =>
      String(a.qualifiedName ?? a.label).localeCompare(String(b.qualifiedName ?? b.label)) || a.id.localeCompare(b.id)
    ), [graph, section, profileId]);
  const groupLabels = useMemo(() => {
    const targets = new Map<string,Set<string>>();
    for (const e of graph.edges) {
      if (e.type !== "DESIGNATES_TERM" && e.type !== "GOVERNS_VOCABULARY") continue;
      const ids = targets.get(e.source) ?? new Set<string>();
      ids.add(e.target);
      targets.set(e.source,ids);
    }
    for (const e of graph.edges) {
      if (e.type === "VOCABULARY_HAS_VALUE" && targets.has(e.source)) targets.set(e.target, targets.get(e.source)!);
    }
    return new Map([...targets].map(([id, ids]) => [
      id,
      [...ids].map(target => lookup.nodes.get(target)?.qualifiedName ?? lookup.nodes.get(target)?.label ?? target).sort()
    ]));
  }, [graph, lookup]);
  const recordsByNode = useMemo(() => {
    const index = new Map<string, CompanionRawRecord[]>();
    for (const record of records) {
      const entries = index.get(record.nodeId);
      if (entries) entries.push(record);
      else index.set(record.nodeId, [record]);
    }
    return index;
  }, [records]);
  const unknownFieldsByNode = useMemo(() => {
    const index = new Map<string, CompanionUnknownField[]>();
    for (const field of unknownFields) {
      const entries = index.get(field.nodeId);
      if (entries) entries.push(field);
      else index.set(field.nodeId, [field]);
    }
    return index;
  }, [unknownFields]);
  const tableNodes = useMemo(() => section === "vocabularies-glossary" && inventory === "table"
    ? [...visibleNodes].sort((a,b) => a.label.localeCompare(b.label) * (descending ? -1 : 1) || a.id.localeCompare(b.id))
    : visibleNodes, [section, inventory, visibleNodes, descending]);
  const groupedRows = useMemo(() => {
    const groups = new Map<string, CanonicalNode[]>();
    for (const node of visibleNodes) {
      for (const label of groupLabels.get(node.id) ?? ["Not declared"]) {
        const nodes = groups.get(label);
        if (nodes) nodes.push(node);
        else groups.set(label, [node]);
      }
    }
    return [...groups].sort(([a],[b]) => a.localeCompare(b)).flatMap(([label, nodes]) =>
      nodes.sort((a,b) => String(a.qualifiedName ?? a.label).localeCompare(String(b.qualifiedName ?? b.label)) || a.id.localeCompare(b.id))
        .map(node => ({label,node}))
    );
  }, [visibleNodes, groupLabels]);
  const isGroupedGlossary = section === "vocabularies-glossary" && inventory !== "table";
  const inventorySize = isGroupedGlossary ? groupedRows.length : tableNodes.length;
  const pageSize = 50;
  const pageCount = Math.ceil(inventorySize / pageSize);
  const page = Math.max(0, Math.min(pageCount - 1, inventoryPage));
  const groupedPageRows = isGroupedGlossary
    ? groupedRows.slice(page * pageSize, (page + 1) * pageSize)
    : [];
  const pageRows = isGroupedGlossary
    ? groupedPageRows.map(row => row.node)
    : tableNodes.slice(page * pageSize, (page + 1) * pageSize);
  const pageNodes = isGroupedGlossary
    ? [...new Map(groupedPageRows.map(row => [row.node.id,row.node])).values()]
    : pageRows;
  const selectedCandidate = selectedCompanionItemId ? lookup.nodes.get(selectedCompanionItemId) : undefined;
  const selectedCompanionItem = selectedCandidate && sectionKinds[section].includes(selectedCandidate.kind)
    ? selectedCandidate
    : undefined;

  return (
    <SourceExcerptContext.Provider value={onRequestSourceExcerpt}>
    <section className="ose-companion-panel" aria-labelledby="companion-panel-heading">
      <h2 id="companion-panel-heading">Profiles &amp; Companion Browser</h2>
      {selectedConceptId && (
        <p>
          Focused concept:{" "}
          <NodeLink graph={graph} nodeId={selectedConceptId} onNavigate={onNavigate} />
        </p>
      )}
      <div role="tablist" aria-label="Companion browser categories">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`companion-tab-${item.id}`}
            aria-selected={section === item.id}
            aria-controls="companion-browser-panel"
            onClick={() => selectSection(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <section
        role="tabpanel"
        id="companion-browser-panel"
        aria-labelledby={`companion-tab-${section}`}
      >
        {section === "vocabularies-glossary" && <label>Inventory view <select value={inventory} onChange={e => setInventory(e.currentTarget.value)}>
          <option value="grouped">Grouped by declared target</option><option value="table">Sortable table</option></select></label>}
        {section === "vocabularies-glossary" && inventory === "table" && pageNodes.length > 0 ? <table>
          <caption>Terminology inventory</caption><thead><tr>
            <th scope="col" aria-sort={descending ? "descending" : "ascending"}><button onClick={() => setDescending(!descending)}>Name</button></th>
            <th scope="col">Kind</th><th scope="col">Declared targets</th></tr></thead>
          <tbody>{(pageRows as CanonicalNode[]).map(n =>
            <tr key={n.id}><td><button onClick={() => selectCompanionItem(n.id)}>{n.label}</button></td><td>{n.kind}</td>
              <td>{(groupLabels.get(n.id) ?? []).join(", ") || "Not declared"}</td></tr>)}</tbody>
        </table> : isGroupedGlossary && groupedPageRows.length > 0 ? [...new Set(groupedPageRows.map(row => row.label))].map(label =>
          <details key={label}><summary>{label}</summary><ul>{groupedPageRows.filter(row => row.label === label).map(({node}) =>
            <li key={node.id}><button onClick={() => selectCompanionItem(node.id)}>{node.label}</button> · {node.kind}</li>)}</ul></details>) : pageNodes.length === 0 ? (
          <p>No declarations in this category.</p>
        ) : (
          pageNodes.map((node) => (
            <CompanionCard
              key={node.id}
              graph={graph}
              lookup={lookup}
              node={node}
              records={recordsByNode.get(node.id) ?? []}
              unknownFields={unknownFieldsByNode.get(node.id) ?? []}
              onNavigate={onNavigate}
              onSelectItem={selectCompanionItem}
            />
          ))
        )}
      </section>
      {pageCount > 1 && <nav aria-label="Companion inventory pages">
        <button type="button" disabled={page === 0} onClick={() => setInventoryPage(page - 1)}>Previous inventory page</button>
        <span role="status">Inventory page {page + 1} of {pageCount} · {inventorySize} items</span>
        <button type="button" disabled={page + 1 >= pageCount} onClick={() => setInventoryPage(page + 1)}>Next inventory page</button>
      </nav>}
      {selectedCompanionItem && (
        <section aria-labelledby="selected-companion-item-heading" data-testid="companion-item-detail">
          <h2 id="selected-companion-item-heading">Selected item details</h2>
          <CompanionCard
            graph={graph}
            lookup={lookup}
            node={selectedCompanionItem}
            records={recordsByNode.get(selectedCompanionItem.id) ?? []}
            unknownFields={unknownFieldsByNode.get(selectedCompanionItem.id) ?? []}
            onNavigate={onNavigate}
            onSelectItem={selectCompanionItem}
          />
        </section>
      )}
      {enrichment.unavailableDocumentIds.length > 0 && (
        <details>
          <summary>Some source documents do not retain exact text</summary>
          <ul>
            {enrichment.unavailableDocumentIds.map((documentId) => (
              <li key={documentId}>{documentId}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
    </SourceExcerptContext.Provider>
  );
}
