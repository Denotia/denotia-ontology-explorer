import { useMemo, useState, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import {
  exportToDbml,
  exportToJsonLd,
  exportToJsonSchema,
  exportToMermaid,
  exportToOdcs,
  exportToOssieSql2026,
  exportToTurtle,
  importRdfToOssie,
  upgradeYamlDocumentTo03,
  type ConversionReport,
  type RdfInputFormat
} from "@denotia/converters-local";
import type { CanonicalGraph } from "@denotia/core";
import { downloadArtifact } from "./workspace-report.js";

type PanelOperation = "export" | "rdf-import" | "upgrade";
type ExportFormat = "mermaid" | "dbml" | "json-schema" | "odcs" | "ossie-sql-2026" | "turtle" | "jsonld";

const exportFormatLabels: Record<ExportFormat, string> = {
  mermaid: "Mermaid",
  dbml: "DBML",
  "json-schema": "JSON Schema",
  odcs: "Open Data Contract Standard (ODCS v3.1.0)",
  "ossie-sql-2026": "OSSIE SQL 2026",
  turtle: "Turtle (OWL/SKOS subset)",
  jsonld: "JSON-LD (OWL/SKOS subset)"
};

const rdfFormatLabels: Record<RdfInputFormat, string> = {
  turtle: "Turtle",
  jsonld: "JSON-LD",
  rdfxml: "RDF/XML"
};

function safeDownloadName(fileName: string): string {
  const leafName = fileName.split(/[\\/]/).pop() ?? "conversion-output.txt";
  const safeName = Array.from(leafName)
    .filter((character) => {
      const codePoint = character.charCodeAt(0);
      return codePoint >= 32 && codePoint !== 127;
    })
    .join("")
    .trim();
  return safeName || "conversion-output.txt";
}

export interface ConverterPanelProps {
  readonly graph: CanonicalGraph;
  readonly focusIds?: readonly string[];
  readonly extraSection?: ReactNode;
}

/** Local-only preview/import/export panel. All converters consume the supplied canonical graph. */
export function ConverterPanel({ graph, focusIds, extraSection }: ConverterPanelProps): ReactElement {
  const [scope,setScope] = useState("entire-graph");
  const selectedGraph = useMemo(() => {
    if (scope === "entire-graph" || !focusIds) return graph;
    const ids = new Set(focusIds);
    return {...graph,nodes:graph.nodes.filter(n => ids.has(n.id)),edges:graph.edges.filter(e => ids.has(e.source) && ids.has(e.target))};
  }, [scope,focusIds,graph]);
  const [operation, setOperation] = useState<PanelOperation>("export");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("mermaid");
  const [rdfFormat, setRdfFormat] = useState<RdfInputFormat>("turtle");
  const [sourceText, setSourceText] = useState("");
  const [sourceFileName, setSourceFileName] = useState("import.rdf");
  const [report, setReport] = useState<ConversionReport | null>(null);
  const [error, setError] = useState("");
  const [readingFile, setReadingFile] = useState(false);

  const updateSource = (value: string) => {
    setSourceText(value);
    setReport(null);
    setError("");
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setReadingFile(true);
    setError("");
    setReport(null);
    try {
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => reject(reader.error ?? new Error("The selected local file could not be read."));
        reader.readAsText(file);
      });
      updateSource(text);
      setSourceFileName(file.name);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The selected local file could not be read.");
    } finally {
      setReadingFile(false);
    }
  };

  const preview = () => {
    setError("");
    try {
      if (operation === "rdf-import") {
        setReport(importRdfToOssie(sourceText, rdfFormat, sourceFileName));
      } else if (operation === "upgrade") {
        setReport(upgradeYamlDocumentTo03(sourceFileName, sourceText));
      } else {
        const converters: Record<ExportFormat, (value: CanonicalGraph) => ConversionReport> = {
          mermaid: exportToMermaid,
          dbml: exportToDbml,
          "json-schema": exportToJsonSchema,
          odcs: exportToOdcs,
          "ossie-sql-2026": exportToOssieSql2026,
          turtle: exportToTurtle,
          jsonld: exportToJsonLd
        };
        setReport(converters[exportFormat](selectedGraph));
      }
    } catch (caught) {
      setReport(null);
      setError(caught instanceof Error ? caught.message : "The local conversion preview failed.");
    }
  };

  const isTextOperation = operation !== "export";

  return (
    <section aria-labelledby="converter-panel-heading" className="ose-converter-panel">
      <h2 id="converter-panel-heading">Local converters</h2>
      <p>
        Previews run in this browser against the supplied canonical graph or edited local text.
        No network requests are made. Conversion reports identify items outside each bounded output.
      </p>

      <label>
        Canonical graph scope
        <select aria-label="Canonical graph scope" value={scope} disabled={!focusIds?.length} onChange={event => {
          setScope(event.currentTarget.value); setReport(null);
        }}>
          <option value="entire-graph">
            {graph.workspaceId} — entire graph ({graph.nodes.length} nodes, {graph.edges.length} edges)
          </option>
          {!!focusIds?.length && <option value="focus">Focused neighborhood ({focusIds.length} declarations)</option>}
        </select>
      </label>

      <label>
        Conversion
        <select
          aria-label="Conversion"
          value={operation}
          onChange={(event) => {
            setOperation(event.currentTarget.value as PanelOperation);
            setReport(null);
            setError("");
          }}
        >
          <option value="export">Export canonical graph</option>
          <option value="rdf-import">Import RDF text</option>
          <option value="upgrade">Upgrade Ossie YAML 0.2 to 0.3</option>
        </select>
      </label>

      {operation === "export" && (
        <label>
          Export format
          <select
            aria-label="Export format"
            value={exportFormat}
            onChange={(event) => {
              setExportFormat(event.currentTarget.value as ExportFormat);
              setReport(null);
              setError("");
            }}
          >
            {Object.entries(exportFormatLabels).map(([format, label]) => (
              <option key={format} value={format}>{label}</option>
            ))}
          </select>
        </label>
      )}

      {operation === "rdf-import" && (
        <label>
          RDF input format
          <select
            aria-label="RDF input format"
            value={rdfFormat}
            onChange={(event) => {
              setRdfFormat(event.currentTarget.value as RdfInputFormat);
              setReport(null);
              setError("");
            }}
          >
            {Object.entries(rdfFormatLabels).map(([format, label]) => (
              <option key={format} value={format}>{label}</option>
            ))}
          </select>
        </label>
      )}

      {isTextOperation && (
        <div>
          <label>
            {operation === "rdf-import" ? "RDF source text" : "Ossie YAML source text"}
            <textarea
              aria-label={operation === "rdf-import" ? "RDF source text" : "Ossie YAML source text"}
              rows={12}
              spellCheck={false}
              value={sourceText}
              onChange={(event) => updateSource(event.currentTarget.value)}
            />
          </label>
          <label>
            Source file name
            <input
              aria-label="Source file name"
              type="text"
              value={sourceFileName}
              onChange={(event) => {
                setSourceFileName(event.currentTarget.value);
                setReport(null);
              }}
            />
          </label>
          <label>
            Open a local source file
            <input
              aria-label="Open a local source file"
              type="file"
              accept={operation === "rdf-import" ? ".ttl,.nt,.rdf,.xml,.json,.jsonld,.json-ld" : ".yaml,.yml"}
              onChange={(event) => void handleFile(event)}
            />
          </label>
          {readingFile && <p role="status">Reading local file…</p>}
        </div>
      )}

      <button type="button" onClick={preview} disabled={readingFile}>
        Preview conversion
      </button>
      {error && <p role="alert">{error}</p>}

      {report && (
        <section aria-labelledby="conversion-report-heading" aria-live="polite">
          <h3 id="conversion-report-heading">Conversion report</h3>
          <button type="button" onClick={() => downloadArtifact("conversion-report.json",JSON.stringify(report,null,2),"application/json")}>Download fidelity report</button>
          <details><summary>Conversion input</summary>
            {isTextOperation ? <pre>{sourceText}</pre> : <p>{scope === "focus" ? "Focused neighborhood" : "Entire workspace"} · {selectedGraph.nodes.length} declarations · {selectedGraph.edges.length} links</p>}
          </details>
          <p>
            {report.sourceFormat} → {report.targetFormat}
          </p>
          <p>
            Reported lossless: <strong>{report.lossless ? "Yes" : "No"}</strong>.
            {" "}This bounded preview does not imply semantic completeness or round-trip equivalence.
          </p>
          <p>Mapped items: {report.mappedCount}. Carried via annotations: {report.carriedViaAnnotationsCount}.</p>
          <h4>Unconvertible items ({report.unconvertibleItems.length})</h4>
          {report.unconvertibleItems.length ? (
            <ul>
              {report.unconvertibleItems.map((item, index) => (
                <li key={`${item.sourcePath}:${index}`}>
                  <code>{item.sourcePath}</code>: {item.reason}
                </li>
              ))}
            </ul>
          ) : (
            <p>No unconvertible items were reported by this converter.</p>
          )}
          <h4>Output artifacts ({report.outputArtifacts.length})</h4>
          {report.outputArtifacts.length ? (
            report.outputArtifacts.map((artifact, index) => (
              <article key={`${artifact.fileName}:${index}`}>
                <h5>{safeDownloadName(artifact.fileName)}</h5>
                <p>{artifact.mediaType}</p>
                <pre tabIndex={0} aria-label={`Preview of ${safeDownloadName(artifact.fileName)}`}>
                  <code>{artifact.content}</code>
                </pre>
                <button
                  type="button"
                  onClick={() => downloadArtifact(
                    safeDownloadName(artifact.fileName),
                    artifact.content,
                    artifact.mediaType
                  )}
                >
                  Download {safeDownloadName(artifact.fileName)}
                </button>
              </article>
            ))
          ) : (
            <p>This conversion produced no downloadable output artifact.</p>
          )}
        </section>
      )}
      {extraSection}
    </section>
  );
}
