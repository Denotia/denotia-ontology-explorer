import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { CanonicalGraph, SearchFacets, SearchMatch, SearchResultItem } from "@denotia/core";

export interface SearchPaletteProps {
  graph: CanonicalGraph;
  query: string;
  onQueryChange: (query: string) => void;
  facets: SearchFacets;
  onFacetsChange: (facets: SearchFacets) => void;
  onSearch: (query: string, limit: number, facets: SearchFacets) => Promise<SearchResultItem[]>;
  onSelect: (nodeId: string, lineage?: boolean) => void;
}

type Group = SearchResultItem["group"];
const categories: { group: Group; title: string; pill: string; kinds: string[]; icon: string }[] = [
  { group: "business_concepts", title: "Business Concepts", pill: "Concepts", kinds: ["concept"], icon: "◆" },
  { group: "relationships", title: "Relationships", pill: "Relationships", kinds: ["ontology_relationship"], icon: "↔" },
  { group: "vocabulary_and_glossary", title: "Vocabulary & Glossary Terms", pill: "Glossary & Vocabularies", kinds: ["glossary_term", "vocabulary", "vocabulary_value", "external_standard"], icon: "≡" },
  { group: "metrics_and_derivations", title: "Metrics & Derivations", pill: "Metrics & Derivations", kinds: ["metric", "descriptive_derivation", "business_rule"], icon: "Σ" },
  { group: "datasets_and_fields", title: "Logical Datasets & Fields", pill: "Datasets & Fields", kinds: ["dataset", "field", "physical_relation"], icon: "▦" }
];
const facetLabels = {
  domain: "Domain", layer: "Layer", kind: "Node kind", profile: "Country profile",
  documentId: "Source document", status: "Status"
} satisfies Record<keyof SearchFacets, string>;
type Facet = keyof SearchFacets;
type Choices = Record<Facet, Map<string, string>>;
const values = (value: SearchFacets[Facet]): readonly string[] =>
  typeof value === "string" ? [value] : value ?? [];
const humanize = (value: string) => value.replaceAll("_", " ");

function choicesFor(graph: CanonicalGraph): Choices {
  const options = (keys: string[]) => new Map(keys.map(key => [key, humanize(key)]));
  const choices: Choices = {
    domain: new Map(), profile: new Map([["global", "Global"]]),
    documentId: new Map(graph.documents.map(doc => [doc.id, doc.relativePath])),
    layer: options(["ontological", "logical", "physical", "companion"]),
    kind: options(["concept", "EntityType", "ValueType", "BuiltIn", ...categories.slice(1).flatMap(c => c.kinds)]),
    status: options(["mapped", "unmapped", "has_diagnostics", "curated", "working_draft"])
  };
  for (const node of graph.nodes) {
    if (node.domainId && !choices.domain.has(node.domainId)) choices.domain.set(node.domainId, node.domainId);
    if (node.kind === "domain") choices.domain.set(node.id, node.qualifiedName ?? node.label);
    if (node.kind === "profile") {
      const id = node.qualifiedName ?? node.id;
      choices.profile.set(id, `${node.label} (${id})`);
      const country = node.attributes?.["countryCode"];
      if (typeof country === "string" && country.toLowerCase() !== id.toLowerCase()) {
        choices.profile.set(country, `Country: ${country}`);
      }
    }
  }
  return choices;
}

function Filters({ facets, onFacetsChange, choices }: Pick<SearchPaletteProps, "facets" | "onFacetsChange"> & { choices: Choices }) {
  const [expanded, setExpanded] = useState(false);
  function change(key: Facet, selection: readonly string[]) {
    const next = { ...facets };
    if (selection.length) next[key] = selection;
    else delete next[key]; // An empty array is not a wildcard in the core contract.
    onFacetsChange(next);
  }
  const kinds = values(facets.kind);
  return <>
    <div role="group" aria-label="Result categories" style={{ display: "flex", flexWrap: "wrap", gap: ".35rem" }}>
      <button type="button" aria-pressed={!kinds.length} onClick={() => change("kind", [])}>All</button>
      {categories.map(category => <button key={category.group} type="button"
        aria-pressed={kinds.length === category.kinds.length && category.kinds.every(k => kinds.includes(k))}
        onClick={() => change("kind", category.kinds)}>{category.pill}</button>)}
    </div>
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary><span>More filters</span>{Object.keys(facets).length > 0 && ` (${Object.keys(facets).length} active)`}</summary>
      {expanded && <>
      <p className="ose-caption">Select any values within a filter. Results must match every active filter.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(12rem, 100%), 1fr))", gap: ".5rem" }}>
        {(Object.keys(facetLabels) as Facet[]).map(key => {
          const selection = values(facets[key]);
          // Keep a deep-linked filter visible even if it isn't present in this workspace.
          const entries = new Map(choices[key]);
          for (const value of selection) if (!entries.has(value)) entries.set(value, value);
          return <label key={key} className="ose-label">{facetLabels[key]}
            <select multiple size={3} value={selection} style={{ display: "block", width: "100%" }}
              onChange={event => change(key, Array.from(event.currentTarget.selectedOptions, opt => opt.value))}>
              {[...entries].map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>;
        })}
      </div>
      <button type="button" onClick={() => onFacetsChange({})}>Clear filters</button>
      </>}
    </details>
  </>;
}

// Offsets are half-open UTF-16 indices into this specific, unmodified surface string.
// In particular, never fold the text again or apply these offsets to the result label.
function highlighted({ value, ranges = [] }: SearchMatch): ReactNode {
  let end = 0;
  const parts: ReactNode[] = [];
  for (const [from, to] of [...ranges].sort(([a], [b]) => a - b)) {
    const start = Math.max(end, from);
    const stop = Math.min(value.length, to);
    if (stop <= start) continue;
    parts.push(value.slice(end, start), <mark key={start}>{value.slice(start, stop)}</mark>);
    end = stop;
  }
  return [...parts, value.slice(end)];
}

function Reasons({ matches }: { matches: SearchMatch[] }) {
  // Keep the worker's explanation and every returned field value. Variants from the
  // same field/language share a prefix (e.g. Polish label and lowercase local term).
  const reasons = new Map<string, { prefix: string; matches: SearchMatch[] }>();
  for (const match of matches) {
    const prefix = match.explanation.endsWith(`: ${match.value}`)
      ? match.explanation.slice(0, -match.value.length)
      : `${match.explanation}: `;
    const key = `${match.field}:${prefix}`;
    if (!reasons.has(key)) reasons.set(key, { prefix, matches: [] });
    reasons.get(key)!.matches.push(match);
  }
  return <div style={{ display: "flex", flexWrap: "wrap", gap: ".35rem", overflowWrap: "anywhere" }}>
    {[...reasons].map(([key, reason]) =>
      <span className="ose-match-chip" key={key} data-match-field={reason.matches[0]!.field}>
        {reason.prefix}{reason.matches.map((m, i) =>
          <Fragment key={i}>{i > 0 && " · "}{highlighted(m)}</Fragment>)}
      </span>)}
  </div>;
}

function supportsLineage(hit: SearchResultItem) {
  return (hit.group === "business_concepts" && hit.kind !== "BuiltIn")
    || hit.group === "relationships" || hit.group === "metrics_and_derivations";
}

function ResultRow({ hit, icon, domain, select }: {
  hit: SearchResultItem; icon: string; domain: string | null; select: (hit: SearchResultItem, lineage?: boolean) => void;
}) {
  const reasonId = useId();
  return <li>
    <div style={{ display: "flex", alignItems: "center", gap: ".35rem" }}>
      <button type="button" className="ose-search-hit" data-search-hit={hit.nodeId}
        aria-describedby={reasonId} onClick={() => select(hit)}
        style={{ flexWrap: "wrap", justifyContent: "flex-start", overflowWrap: "anywhere" }}>
        <span aria-hidden="true">{icon}</span>
        <strong>{hit.label}</strong> <span className="ose-badge">{humanize(hit.kind)}</span>
        {hit.qualifiedName && <code className="ose-muted">{hit.qualifiedName}</code>}
        {domain && <span className="ose-badge">{domain}</span>}
      </button>
      {supportsLineage(hit) && <button type="button" aria-label={`Show Business Lineage for ${hit.label}`}
        onClick={() => select(hit, true)}>Lineage ↵</button>}
    </div>
    <div id={reasonId}><Reasons matches={hit.matches} /></div>
  </li>;
}

function useResults({ graph, query, facets, onSearch }: SearchPaletteProps, active: boolean) {
  // Identity covers workspace replacement as well as query/facet edits. Never
  // render or allow Enter to select a result from a superseded worker request.
  const request = useMemo(() => active && query.trim() ? { query, facets, graph, onSearch } : null,
    [active, query, facets, graph, onSearch]);
  const [reply, setReply] = useState<{ request: typeof request; hits: SearchResultItem[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!request) {
      setReply(null);
      return;
    }
    let current = true;
    async function run(search: NonNullable<typeof request>) {
      try {
        const hits = await search.onSearch(search.query, 50, search.facets);
        if (current) setReply({ request: search, hits, error: null });
      } catch (error) {
        if (current) setReply({ request: search, hits: [], error: error instanceof Error ? error.message : String(error) });
      }
    }
    void run(request);
    return () => { current = false; };
  }, [request]);
  return reply?.request === request ? reply : null;
}

export function SearchPalette(props: SearchPaletteProps) {
  const { graph, query, onQueryChange, facets, onFacetsChange, onSelect } = props;
  // Direct typing retains the non-modal global search; the explicit launcher
  // and global shortcuts open the same results/filters in a native modal.
  const [mode, setMode] = useState<"closed" | "inline" | "modal">(query.trim() ? "inline" : "closed");
  const modal = mode === "modal";
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const inlineInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const choices = useMemo(() => choicesFor(graph), [graph]);
  const reply = useResults(props, mode !== "closed");
  const groups = categories.map(category => ({
    ...category, hits: reply?.hits.filter(hit => hit.group === category.group) ?? []
  }));
  const ordered = groups.flatMap(group => group.hits);

  const open = useCallback((from: Element | null) => {
    if (dialog.current?.open) {
      input.current?.focus();
    } else {
      opener.current = from instanceof HTMLElement ? from : null;
      setMode("modal");
    }
  }, []);
  function close() {
    if (dialog.current?.open) {
      dialog.current.close();
      const target = opener.current;
      (target?.isConnected && target !== document.body ? target : trigger.current)?.focus();
    } else {
      inlineInput.current?.focus();
    }
    setMode("closed");
  }
  function select(hit: SearchResultItem, lineage = false) {
    close();
    if (lineage && supportsLineage(hit)) onSelect(hit.nodeId, true);
    else onSelect(hit.nodeId);
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      const editing = event.composedPath().some(el => el instanceof HTMLElement &&
        (el.isContentEditable || el.matches('input, textarea, select, [role="textbox"], [role="combobox"]')));
      const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !editing;
      const combo = !event.shiftKey && event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey);
      if (!slash && !combo) return;
      const otherModal = document.querySelector("dialog:modal");
      if (otherModal && otherModal !== dialog.current) return;
      event.preventDefault();
      open(document.activeElement);
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [open]);
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal();
      input.current?.focus();
    }
  }, [modal]);

  function keydown(event: ReactKeyboardEvent) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && mode !== "closed") {
      event.preventDefault();
      close();
      return;
    }
    const target = event.target;
    if (modal && event.key === "Tab") {
      if (event.shiftKey && target === input.current) {
        event.preventDefault();
        closeButton.current?.focus();
      } else if (!event.shiftKey && target === closeButton.current) {
        event.preventDefault();
        input.current?.focus();
      }
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const buttons = Array.from(results.current?.querySelectorAll<HTMLButtonElement>("button[data-search-hit]") ?? []);
    const at = buttons.findIndex(button => button === target);
    if (at === -1 && target !== inlineInput.current && target !== input.current) return;
    if (ordered.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? at + 1 : (at < 0 ? -1 : at - 1);
      buttons[(next + buttons.length) % buttons.length]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const hit = ordered[Math.max(at, 0)];
      if (hit) select(hit, event.shiftKey);
    }
  }

  const panel = <>
    <Filters facets={facets} onFacetsChange={onFacetsChange} choices={choices} />
    <div role="status" className="ose-caption">
      {!query.trim() ? "Type to search workspace declarations." : !reply ? "Searching…"
        : reply.error ? "" : ordered.length ? `${ordered.length} search results` : "No matching semantic declarations."}
    </div>
    {reply?.error && <p role="alert">{reply.error}</p>}
    <div ref={results}>
      {groups.filter(group => group.hits.length > 0).map(group =>
        <section key={group.group} aria-labelledby={`${id}-${group.group}`}>
          <h3 id={`${id}-${group.group}`}>{group.title}</h3>
          <ul className="ose-search-list">
            {group.hits.map(hit => <ResultRow key={hit.nodeId} hit={hit} icon={group.icon} select={select}
              domain={hit.domainId ? choices.domain.get(hit.domainId) ?? hit.domainId : null} />)}
          </ul>
        </section>)}
    </div>
  </>;
  return <div className="ose-topbar-search" onKeyDown={keydown} onBlur={event => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setMode("closed");
  }}>
    <label htmlFor={`${id}-inline`} className="ose-visually-hidden">Search</label>
    <input id={`${id}-inline`} ref={inlineInput} type="search" data-testid={modal ? undefined : "global-search"}
      placeholder="Search concepts, synonyms, terms…" value={query} onClick={() => setMode("inline")}
      onChange={event => { setMode("inline"); onQueryChange(event.currentTarget.value); }} />
    <button type="button" ref={trigger} className="ose-search-palette-btn" aria-haspopup="dialog" aria-keyshortcuts="/ Control+k Meta+k"
      aria-label="Open search palette" onClick={event => open(event.currentTarget)}><span className="ose-search-trigger-text">Search palette </span><kbd>/</kbd></button>
    {mode === "inline" && query.trim() && <section className="ose-search-panel" aria-label="Search results">
      <h2>Search Results</h2>{panel}
    </section>}
    {modal && <dialog ref={dialog} className="ose-search-dialog" aria-labelledby={`${id}-title`} aria-modal="true"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="ose-modal-header">
        <h2 id={`${id}-title`}>Search workspace</h2>
      </div>
      <div className="ose-modal-body">
        <label htmlFor={`${id}-query`} className="ose-label">Search </label>
        <input id={`${id}-query`} ref={input} type="search" className="ose-search-modal-input" data-testid="global-search" value={query}
          aria-describedby={`${id}-help`} onChange={event => onQueryChange(event.currentTarget.value)} />
        <p className="ose-caption" id={`${id}-help`}>Tab through categories and filters. ↑ / ↓ move through results.
          Enter opens a result; Shift+Enter opens its lineage when available. Esc closes search.</p>
        {panel}
      </div>
      <div className="ose-modal-footer">
        <button ref={closeButton} type="button" className="ose-btn-secondary" onClick={close}>Close search</button>
      </div>
    </dialog>}
  </div>;
}
