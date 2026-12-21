import { useState } from "react";
import type { SourceLocation } from "@denotia/core";

export interface SourceSpan {
  startLine: number;
  highlightStart: number;
  highlightEnd: number;
  startColumn: number;
  endColumn: number | null;
  text: string;
}
export type ReadSourceSpan = (documentId: string, path: string) => Promise<SourceSpan>;

export function DescriptionEvidence({ location, read }: {location: SourceLocation; read: ReadSourceSpan}) {
  const [span, setSpan] = useState<SourceSpan | null>(null);
  const [error, setError] = useState("");
  const path = `${location.path === "/" ? "" : location.path}/description`;
  return <details onToggle={e => {
    if (e.currentTarget.open && !span) void read(location.documentId,path).then(setSpan, reason => setError(String(reason)));
  }}>
    <summary>Description source</summary>
    {!span ? <p role="status">{error || "Reading source…"}</p> : <>
      <p>{location.relativePath}:{span.highlightStart}:{span.startColumn} · <code>{path}</code></p>
      <pre><code>{span.text.split(/\r\n|\r|\n/).map((text,i) => {
        const line = span.startLine + i;
        const from = line === span.highlightStart ? span.startColumn - 1 : 0;
        const to = line === span.highlightEnd && span.endColumn !== null ? span.endColumn - 1 : text.length;
        return <span key={line}>{i > 0 && "\n"}{line < span.highlightStart || line > span.highlightEnd ? text :
          <>{text.slice(0,from)}<mark>{text.slice(from,to)}</mark>{text.slice(to)}</>}</span>;
      })}</code></pre>
    </>}
  </details>;
}
