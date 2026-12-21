import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { Icon } from "@denotia/ui-workbench";
import type { ImportSummaryData } from "./import-summary.js";

/** Minimal safe Markdown renderer: React elements only, no raw HTML, http(s) links only. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (m[1]) out.push(<code key={key++}>{token.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else {
      const [, label, url] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)!;
      out.push(/^https?:\/\//i.test(url!)
        ? <a key={key++} href={url} target="_blank" rel="noopener noreferrer">{label}</a>
        : label);
    }
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function MarkdownView({ text }: { text: string }): ReactElement {
  const lines = text.split(/\r\n|\n|\r/);
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^```/.test(line)) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) code.push(lines[i]!);
      i++;
      blocks.push(<pre key={key++}><code>{code.join("\n")}</code></pre>);
    } else if (/^\s*$/.test(line)) {
      i++;
    } else if (/^#{1,6}\s/.test(line)) {
      const level = /^#+/.exec(line)![0].length;
      const Tag = `h${Math.min(6, level + 2)}` as "h3";
      blocks.push(<Tag key={key++}>{inline(line.replace(/^#+\s+/, ""))}</Tag>);
      i++;
    } else if (/^\s*[-*]\s/.test(line)) {
      const items: string[] = [];
      for (; i < lines.length && /^\s*[-*]\s/.test(lines[i]!); i++) items.push(lines[i]!.replace(/^\s*[-*]\s+/, ""));
      blocks.push(<ul key={key++}>{items.map((item, n) => <li key={n}>{inline(item)}</li>)}</ul>);
    } else if (/^\s*\d+\.\s/.test(line)) {
      const items: string[] = [];
      for (; i < lines.length && /^\s*\d+\.\s/.test(lines[i]!); i++) items.push(lines[i]!.replace(/^\s*\d+\.\s+/, ""));
      blocks.push(<ol key={key++}>{items.map((item, n) => <li key={n}>{inline(item)}</li>)}</ol>);
    } else if (/^\|/.test(line)) {
      const rows: string[] = [];
      for (; i < lines.length && /^\|/.test(lines[i]!); i++) rows.push(lines[i]!);
      blocks.push(<pre key={key++}>{rows.join("\n")}</pre>);
    } else {
      const para: string[] = [];
      for (; i < lines.length && !/^\s*$/.test(lines[i]!) && !/^(#{1,6}\s|```|\s*[-*]\s|\s*\d+\.\s|\|)/.test(lines[i]!); i++) para.push(lines[i]!);
      blocks.push(<p key={key++}>{inline(para.join(" "))}</p>);
    }
  }
  return <div className="ose-markdown" data-testid="markdown-view">{blocks}</div>;
}

export interface ImportSummaryPanelProps {
  readonly summary: ImportSummaryData | null;
  /** Changes whenever a new import completes, so the panel closes and resets for the new workspace. */
  readonly importId: string | null;
}

export function ImportSummaryPanel({ summary, importId }: ImportSummaryPanelProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [markdownPath, setMarkdownPath] = useState<string | null>(null);

  useEffect(() => {
    setMarkdownPath(null);
    setOpen(false);
  }, [importId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!summary) return null;
  const markdown = summary.skipped.find(f => f.relativePath === markdownPath);
  const alerts = summary.notices.filter(n => n.level !== "info").length;

  return <>
    <button
      type="button"
      className="ose-rail-btn ose-summary-trigger"
      data-testid="import-summary-trigger"
      title="Import summary"
      onClick={() => setOpen(true)}
    >
      <Icon name="summary" />
      <span className="ose-rail-label">Import summary{alerts > 0 ? ` (${alerts})` : ""}</span>
    </button>
    {open && <div className="ose-modal-backdrop" role="dialog" aria-modal="true" aria-label="Import summary"
      onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div className="ose-modal-card ose-summary-dialog" data-testid="import-summary">
        <div className="ose-modal-header">
          <div className="ose-modal-title-group">
            <span className="ose-modal-icon"><Icon name="summary" size={18} /></span>
            <div>
              <h2>Import summary</h2>
              <p className="ose-modal-subtitle">
                {summary.documents.length} document(s) · {summary.diagnostics.error} errors, {summary.diagnostics.warning} warnings
              </p>
            </div>
          </div>
          <button type="button" className="ose-modal-close" aria-label="Close" autoFocus onClick={() => setOpen(false)}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="ose-modal-body">
          {markdown?.markdownText !== undefined ? <>
            <div><button type="button" className="ose-btn-secondary" onClick={() => setMarkdownPath(null)}>← Back to summary</button></div>
            <h3>{markdown.relativePath}</h3>
            <MarkdownView text={markdown.markdownText}/>
          </> : <>
            {summary.notices.length > 0 && <ul className="ose-summary-notices" aria-label="Import notifications">
              {summary.notices.map((n, idx) => <li key={idx} className={`ose-notice-${n.level}`}
                role={n.level === "error" ? "alert" : "status"}><strong>{n.level.toUpperCase()}:</strong> {n.message}</li>)}
            </ul>}
            <div className="ose-summary-grid"><section><h3>Imported content</h3>
            <table><thead><tr><th scope="col">Type</th><th scope="col">Count</th></tr></thead>
              <tbody>{summary.counts.map(c => <tr key={c.label}><th scope="row">{c.label}</th><td>{c.count}</td></tr>)}</tbody></table>
            <p>Diagnostics: {summary.diagnostics.error} errors, {summary.diagnostics.warning} warnings, {summary.diagnostics.info} info.</p></section>
            <section><h3>Details</h3>
            {summary.names.map(group => <details key={group.label}>
              <summary>{group.label} ({group.items.length})</summary>
              <ul>{group.items.map((item, n) => <li key={n}>{item}</li>)}</ul>
            </details>)}
            <details>
              <summary>Documents ({summary.documents.length})</summary>
              <ul>{summary.documents.map(d => <li key={d.relativePath}>{d.relativePath} — {d.kind}{d.version ? ` (${d.version})` : ""}</li>)}</ul>
            </details>
            {summary.skipped.length > 0 && <details open>
              <summary>Skipped files ({summary.skipped.length})</summary>
              <ul>{summary.skipped.map(f => <li key={f.relativePath}>
                {f.markdownText !== undefined
                  ? <button type="button" onClick={() => setMarkdownPath(f.relativePath)}>View {f.relativePath}</button>
                  : f.relativePath}
              </li>)}</ul>
            </details>}
            </section></div>
          </>}
        </div>
        <div className="ose-modal-footer">
          <button type="button" className="ose-btn-secondary" onClick={() => setOpen(false)}>Close</button>
        </div>
      </div>
    </div>}
  </>;
}
