import type {
  CanonicalGraph,
  CanonicalNode,
  Diagnostic,
  SearchMatch,
  SearchResultItem,
  SourceLocation
} from "./types.js";

const POLISH_AND_LATIN_MAP: Record<string, string> = {
  ą: "a",
  ć: "c",
  ę: "e",
  ł: "l",
  ń: "n",
  ó: "o",
  ś: "s",
  ź: "z",
  ż: "z",
  ß: "ss",
  æ: "ae",
  ø: "o"
};

function foldCharacter(character: string): string {
  let out = "";
  for (const ch of character.normalize("NFD").toLowerCase()) {
    if (ch >= "\u0300" && ch <= "\u036f") continue;
    out += POLISH_AND_LATIN_MAP[ch] ?? ch;
  }
  return out;
}

export function foldAscii(input: string): string {
  if (/^[\x20-\x7e]*$/.test(input)) return input.toLowerCase();
  let out = "";
  for (const character of input.normalize("NFC")) out += foldCharacter(character);
  return out;
}

function splitIdentifierSegment(segment: string): string[] {
  const folded = foldAscii(segment);
  const camelParts = segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/\s+/)
    .map(foldAscii)
    .filter(Boolean);
  return [...new Set([folded, ...camelParts])];
}

export function tokenizeSearchText(input: string): string[] {
  return input
    .normalize("NFC")
    .split(/[\s._\-/:]+/)
    .flatMap(splitIdentifierSegment)
    .filter((token) => token.length > 0);
}

function editDistanceBounded(a: string, b: string, maxDist: number): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    let rowMin = dp[0];
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
      if (dp[j]! < rowMin) rowMin = dp[j]!;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[b.length]!;
}

/**
 * Maps each UTF-16 code unit in the folded string back to the original surface
 * span. This is intentionally built from original code points: folds such as
 * Ł -> l and ß -> ss change length, but search ranges must remain UTF-16 offsets
 * into the unmodified value.
 */
function foldedSurfaceMap(value: string): { folded: string; spans: [number, number][] } {
  let folded = "";
  const spans: [number, number][] = [];
  let offset = 0;
  for (const character of value) {
    const start = offset;
    offset += character.length;
    const end = offset;
    const piece = foldCharacter(character);
    folded += piece;
    for (let i = 0; i < piece.length; i++) spans.push([start, end]);
  }
  return { folded, spans };
}

function findHighlightRanges(rawValue: string, rawQuery: string): [number, number][] {
  const surface = foldedSurfaceMap(rawValue);
  const foldedQuery = foldAscii(rawQuery.trim());
  if (!foldedQuery) return [];
  const idx = surface.folded.indexOf(foldedQuery);
  if (idx >= 0) {
    const first = surface.spans[idx];
    const last = surface.spans[idx + foldedQuery.length - 1];
    return first && last ? [[first[0], last[1]]] : [];
  }
  const ranges: [number, number][] = [];
  for (const token of tokenizeSearchText(rawQuery)) {
    const tokenIndex = surface.folded.indexOf(token);
    if (tokenIndex < 0) continue;
    const first = surface.spans[tokenIndex];
    const last = surface.spans[tokenIndex + token.length - 1];
    if (first && last) ranges.push([first[0], last[1]]);
  }
  return [...new Map(ranges.map((range) => [`${range[0]}:${range[1]}`, range])).values()].sort(
    (a, b) => a[0] - b[0]
  );
}

interface IndexedCandidateField {
  field: SearchMatch["field"];
  weight: number;
  value: string;
  folded: string;
  lower: string;
  tokens: string[];
  tokenSet: Set<string>;
  language?: string | null;
  explanationPrefix: string;
  allowFuzzy: boolean;
}

interface IndexedNodeEntry {
  node: CanonicalNode;
  group: SearchResultItem["group"];
  fields: IndexedCandidateField[];
  profileIds: string[];
  statuses: string[];
  documentId: string | null;
  tokenSet: Set<string>;
}

export type SearchFacetValue = string | readonly string[];

/** Optional, combinable filters. Arrays are OR'd within a facet; facets are AND'd. */
export interface SearchFacets {
  domain?: SearchFacetValue;
  layer?: SearchFacetValue;
  kind?: SearchFacetValue;
  profile?: SearchFacetValue;
  documentId?: SearchFacetValue;
  status?: SearchFacetValue;
}

export interface SearchIndex {
  query: (rawQuery: string, limit?: number, facets?: SearchFacets) => SearchResultItem[];
}

const MULTIPLIER: Record<SearchMatch["matchClass"], number> = {
  exact: 4.0,
  prefix: 2.5,
  token: 1.6,
  fuzzy: 0.75
};

const MATCH_RANK: Record<SearchMatch["matchClass"], number> = {
  exact: 4,
  prefix: 3,
  token: 2,
  fuzzy: 1
};

function mapNodeGroup(node: CanonicalNode): SearchResultItem["group"] | null {
  switch (node.kind) {
    case "concept":
      return "business_concepts";
    case "ontology_relationship":
      return "relationships";
    case "glossary_term":
    case "vocabulary":
    case "vocabulary_value":
    case "external_standard":
      return "vocabulary_and_glossary";
    case "metric":
    case "descriptive_derivation":
    case "business_rule":
      return "metrics_and_derivations";
    case "dataset":
    case "field":
    case "physical_relation":
      return "datasets_and_fields";
    default:
      return null;
  }
}

const indexCache = new WeakMap<CanonicalGraph, SearchIndex>();

function makeIndexedField(
  field: SearchMatch["field"],
  weight: number,
  value: string,
  explanationPrefix: string,
  allowFuzzy: boolean,
  language?: string | null
): IndexedCandidateField {
  const tokens = tokenizeSearchText(value);
  return {
    field,
    weight,
    value,
    folded: foldAscii(value),
    lower: value.toLowerCase(),
    tokens,
    tokenSet: new Set(tokens),
    ...(language !== undefined ? { language } : {}),
    explanationPrefix,
    allowFuzzy
  };
}

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(collectStrings);
  return [];
}

function normalizedStatus(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const status = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ["mapped", "unmapped", "has_diagnostics", "curated", "working_draft"].includes(status)
    ? [status]
    : [];
}

function sourceLocation(node: CanonicalNode): SourceLocation | null {
  return node.provenance.origin === "source" ? node.provenance : null;
}

interface DiagnosticIntervalIndex {
  starts: number[];
  prefixMaxEnds: number[];
  paths: Set<string>;
}

function indexDiagnostics(diagnostics: readonly Diagnostic[]): Map<string, DiagnosticIntervalIndex> {
  const grouped = new Map<string, Array<{ start: number; end: number }>>();
  const pathsByDocument = new Map<string, Set<string>>();
  for (const diagnostic of diagnostics) {
    const location = diagnostic.location;
    const paths = pathsByDocument.get(location.documentId) ?? new Set<string>();
    paths.add(location.path);
    pathsByDocument.set(location.documentId, paths);
    if (location.startOffset === undefined) continue;
    const intervals = grouped.get(location.documentId) ?? [];
    intervals.push({
      start: location.startOffset,
      end: location.endOffset ?? location.startOffset
    });
    grouped.set(location.documentId, intervals);
  }
  const indexed = new Map<string, DiagnosticIntervalIndex>();
  for (const [documentId, intervals] of grouped) {
    intervals.sort((a, b) => a.start - b.start || a.end - b.end);
    let maxEnd = -1;
    const prefixMaxEnds = intervals.map(({ end }) => {
      maxEnd = Math.max(maxEnd, end);
      return maxEnd;
    });
    indexed.set(documentId, {
      starts: intervals.map(({ start }) => start),
      prefixMaxEnds,
      paths: pathsByDocument.get(documentId) ?? new Set()
    });
  }
  for (const [documentId, paths] of pathsByDocument) {
    if (indexed.has(documentId)) continue;
    indexed.set(documentId, { starts: [], prefixMaxEnds: [], paths });
  }
  return indexed;
}

function diagnosticOverlapsNode(
  diagnosticsByDocument: ReadonlyMap<string, DiagnosticIntervalIndex>,
  node: CanonicalNode
): boolean {
  const location = sourceLocation(node);
  if (!location) return false;
  const diagnostics = diagnosticsByDocument.get(location.documentId);
  if (!diagnostics) return false;
  if (location.startOffset === undefined) return diagnostics.paths.has(location.path);
  const nodeEnd = location.endOffset ?? location.startOffset;
  let low = 0;
  let high = diagnostics.starts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (diagnostics.starts[middle]! <= nodeEnd) low = middle + 1;
    else high = middle;
  }
  let left = 0;
  let right = low;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (diagnostics.prefixMaxEnds[middle]! >= location.startOffset) right = middle;
    else left = middle + 1;
  }
  return (
    (left < low && diagnostics.prefixMaxEnds[left]! >= location.startOffset) ||
    diagnostics.paths.has(location.path)
  );
}

function asValues(value: SearchFacetValue | undefined): readonly string[] | null {
  if (value === undefined) return null;
  return typeof value === "string" ? [value] : value;
}

function facetMatches(
  selected: SearchFacetValue | undefined,
  candidates: readonly string[]
): boolean {
  const values = asValues(selected);
  return values === null || values.some((value) => candidates.includes(value));
}

function isNumericCode(value: string): boolean {
  return /^(?:\d+|[A-Za-z]*\d+[A-Za-z0-9]*)$/.test(value.trim());
}

function phraseAdjacencyBonus(queryTokens: string[], fieldTokens: string[]): number {
  if (queryTokens.length < 2) return 0;
  for (let start = 0; start <= fieldTokens.length - queryTokens.length; start++) {
    if (queryTokens.every((token, offset) => fieldTokens[start + offset] === token)) return 0.15;
  }
  return 0;
}

export function createSearchIndex(graph: CanonicalGraph): SearchIndex {
  const cached = indexCache.get(graph);
  if (cached) return cached;

  const diagnosticsByDocument = indexDiagnostics(graph.diagnostics);
  const profileTermsByNode = new Map<string, { lang: string; value: string; profileId: string }[]>();
  const profileIdsByNode = new Map<string, Set<string>>();
  const profileDefinitionsByNode = new Map<string, string[]>();
  for (const profile of graph.nodes) {
    if (profile.kind !== "profile") continue;
    const annotations =
      (profile.attributes?.["annotations"] as Record<string, unknown>[] | undefined) ?? [];
    for (const annotation of annotations) {
      const targetId =
        typeof annotation["targetNodeId"] === "string" ? annotation["targetNodeId"] : null;
      if (!targetId) continue;
      const list = profileTermsByNode.get(targetId) ?? [];
      const labels = annotation["labels"] as Record<string, string> | undefined;
      if (labels) {
        for (const [lang, value] of Object.entries(labels)) {
          if (typeof value === "string") list.push({ lang, value, profileId: profile.id });
        }
      }
      const localTerms = annotation["localTerms"] as Record<string, string[]> | undefined;
      if (localTerms) {
        for (const [lang, values] of Object.entries(localTerms)) {
          for (const value of values) {
            if (typeof value === "string") list.push({ lang, value, profileId: profile.id });
          }
        }
      }
      const profileIds = profileIdsByNode.get(targetId) ?? new Set<string>();
      profileIds.add(profile.id);
      if (profile.qualifiedName) profileIds.add(profile.qualifiedName);
      if (typeof profile.attributes?.["countryCode"] === "string") {
        profileIds.add(profile.attributes["countryCode"] as string);
      }
      if (labels) {
        for (const language of Object.keys(labels)) profileIds.add(language);
      }
      if (localTerms) {
        for (const language of Object.keys(localTerms)) profileIds.add(language);
      }
      profileIdsByNode.set(targetId, profileIds);
      if (typeof annotation["localDefinition"] === "string") {
        const definitions = profileDefinitionsByNode.get(targetId) ?? [];
        definitions.push(annotation["localDefinition"]);
        profileDefinitionsByNode.set(targetId, definitions);
      }
      profileTermsByNode.set(targetId, list);
    }
  }

  const glossaryFieldsByTarget = new Map<string, IndexedCandidateField[]>();
  const byId = new Map(graph.nodes.map(n => [n.id,n]));
  for (const edge of graph.edges) {
    if (edge.type !== "DESIGNATES_TERM") continue;
    const term = byId.get(edge.source);
    if (!term || term.kind !== "glossary_term") continue;
    const list = glossaryFieldsByTarget.get(edge.target) ?? [];
    const target = byId.get(edge.target);
    if (target && term.label !== target.label) {
      list.push(
        makeIndexedField("preferredLabel", 100, term.label, "Matched preferred label", true)
      );
    }
    for (const synonym of term.synonyms ?? []) {
      list.push(makeIndexedField("synonyms", 80, synonym, `Matched synonym: ${synonym}`, true));
    }
    if (term.definition) {
      list.push(
        makeIndexedField("definition", 35, term.definition, "Matched definition", false)
      );
    }
    glossaryFieldsByTarget.set(edge.target, list);
  }

  const mappedNodeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (
      edge.type === "MAPS_CONCEPT_TO_DATASET" ||
      edge.type === "MAPS_RELATIONSHIP_ROLE"
    ) {
      mappedNodeIds.add(edge.source);
      mappedNodeIds.add(edge.target);
    }
  }

  const entries: IndexedNodeEntry[] = [];
  for (const node of graph.nodes) {
    // Keep the addressable terminology record as well as enriching its designated concept.
    const group = mapNodeGroup(node);
    if (!group) continue;

    const fields: IndexedCandidateField[] = [
      makeIndexedField("preferredLabel", 100, node.label, "Matched preferred label", true)
    ];
    if (node.qualifiedName) {
      fields.push(
        makeIndexedField("qualifiedName", 95, node.qualifiedName, "Matched qualified name", true)
      );
    }
    if (node.localName && node.localName !== node.qualifiedName) {
      fields.push(makeIndexedField("localName", 90, node.localName, "Matched identifier", true));
    }
    for (const synonym of node.synonyms ?? []) {
      fields.push(
        makeIndexedField("synonyms", 80, synonym, `Matched synonym: ${synonym}`, true)
      );
    }
    fields.push(...(glossaryFieldsByTarget.get(node.id) ?? []));
    for (const term of profileTermsByNode.get(node.id) ?? []) {
      fields.push(
        makeIndexedField(
          "profileTerms",
          78,
          term.value,
          `Matched profile term [${term.lang}]: ${term.value}`,
          true,
          term.lang
        )
      );
    }
    if (node.kind === "vocabulary_value") {
      fields.push(
        makeIndexedField(
          "vocabularyValues",
          65,
          node.localName ?? node.label,
          `Matched vocabulary value: ${node.localName ?? node.label}`,
          !isNumericCode(node.localName ?? node.label)
        )
      );
    }
    if (node.iri?.raw) {
      fields.push(makeIndexedField("iri", 60, node.iri.raw, `Matched IRI: ${node.iri.raw}`, false));
      if (node.iri.expanded && node.iri.expanded !== node.iri.raw) {
        fields.push(
          makeIndexedField("iri", 60, node.iri.expanded, `Matched IRI: ${node.iri.expanded}`, false)
        );
      }
    }
    for (const verbalization of node.verbalizes ?? []) {
      const value = verbalization.replace(/[{}]/g, "");
      fields.push(makeIndexedField("verbalizes", 55, value, "Matched verbalization", false));
    }
    if (node.definition) {
      fields.push(makeIndexedField("definition", 35, node.definition, "Matched definition", false));
    }
    const attributes = node.attributes ?? {};
    if (typeof attributes["glossaryDefinition"] === "string") {
      fields.push(
        makeIndexedField("definition", 35, attributes["glossaryDefinition"], "Matched definition", false)
      );
    }
    for (const definition of profileDefinitionsByNode.get(node.id) ?? []) {
      fields.push(makeIndexedField("definition", 35, definition, "Matched definition", false));
    }
    const aiContext = attributes["aiContext"];
    if (aiContext && typeof aiContext === "object") {
      const context = aiContext as Record<string, unknown>;
      const aiText = [
        ...collectStrings(context["instructions"]),
        ...collectStrings(context["examples"])
      ];
      for (const value of aiText) {
        fields.push(makeIndexedField("aiExamples", 25, value, "Matched AI context", false));
      }
    }

    const explicitStatuses = [
      ...normalizedStatus(attributes["status"]),
      ...normalizedStatus(attributes["disposition"])
    ];
    const statuses = new Set(explicitStatuses);
    if (mappedNodeIds.has(node.id)) statuses.add("mapped");
    if (attributes["curated"] === true) statuses.add("curated");
    if (diagnosticOverlapsNode(diagnosticsByDocument, node)) statuses.add("has_diagnostics");
    const provenance = sourceLocation(node);
    const profileIds = new Set(profileIdsByNode.get(node.id) ?? []);
    if (profileIds.size === 0) profileIds.add("global");
    const uniqueFields = [
      ...new Map(fields.map((field) => [`${field.field}\u0000${field.value}\u0000${field.language ?? ""}`, field])).values()
    ];

    entries.push({
      node,
      group,
      fields: uniqueFields,
      profileIds: [...profileIds],
      statuses: [...statuses],
      documentId: provenance?.documentId ?? null,
      tokenSet: new Set(uniqueFields.flatMap((field) => field.tokens))
    });
  }

  const index: SearchIndex = {
    query(rawQuery: string, limit = 50, facets?: SearchFacets): SearchResultItem[] {
      const qTrimmed = rawQuery.trim().normalize("NFC");
      if (!qTrimmed) return [];
      const qFolded = foldAscii(qTrimmed);
      const qLower = qTrimmed.toLowerCase();
      const qTokens = tokenizeSearchText(qTrimmed);
      const results: SearchResultItem[] = [];
      const fuzzyTokens = new Map<string,boolean>();
      const fuzzyMatch = (token:string, query:string, distance:number) => {
        if (token.length < 4 || Math.abs(token.length-query.length) > distance) return false;
        const cached = fuzzyTokens.get(token);
        if (cached !== undefined) return cached;
        const match = editDistanceBounded(token,query,distance) <= distance;
        fuzzyTokens.set(token,match);
        return match;
      };

      for (const entry of entries) {
        const { node, group, fields } = entry;
        const resultKind = node.conceptType ?? node.kind;
        if (facets) {
          if (!facetMatches(facets.domain, node.domainId ? [node.domainId] : [])) continue;
          if (!facetMatches(facets.layer, [node.layer])) continue;
          const kindFacetValues: string[] = [node.kind, resultKind];
          if (node.kind === "ontology_relationship") {
            kindFacetValues.push("OntologyRelationship", "Relationship");
          }
          if (node.kind === "glossary_term") kindFacetValues.push("VocabularyTerm");
          if (!facetMatches(facets.kind, kindFacetValues)) continue;
          if (!facetMatches(facets.profile, entry.profileIds)) continue;
          if (!facetMatches(facets.documentId, entry.documentId ? [entry.documentId] : [])) continue;
          if (!facetMatches(facets.status, entry.statuses)) continue;
        }

        const hasFullPrefix = fields.some((field) => field.folded.startsWith(qFolded));
        const canMatchTokenPrefix = !/[\s._\-/:]/.test(qFolded);
        const hasSegmentPrefix =
          canMatchTokenPrefix &&
          fields.some((field) => field.tokens.some((token) => token.length > qFolded.length && token.startsWith(qFolded)));
        const hasAllTokens =
          qTokens.length > 0 && qTokens.every((queryToken) => entry.tokenSet.has(queryToken));
        if (
          !hasFullPrefix &&
          !hasSegmentPrefix &&
          !hasAllTokens &&
          !(qTokens.length === 1 && fields.some((field) => field.allowFuzzy))
        ) {
          continue;
        }

        const scoredMatches: { score: number; match: SearchMatch }[] = [];
        for (const candidate of fields) {
          let matchClass: SearchMatch["matchClass"] | null = null;
          let diacriticBonus = 0;
          let phraseBonus = 0;
          const isIri = candidate.field === "iri";

          if (candidate.folded === qFolded) {
            matchClass = "exact";
            if (candidate.lower === qLower) diacriticBonus = 5;
          } else if (
            qFolded.length >= 2 &&
            (candidate.folded.startsWith(qFolded) ||
              (!isIri &&
                candidate.tokens.some(
                  (token) => token.length > qFolded.length && token.startsWith(qFolded)
                )))
          ) {
            matchClass = "prefix";
          } else if (
            !isIri &&
            qTokens.length > 0 &&
            qTokens.every((queryToken) => candidate.tokenSet.has(queryToken))
          ) {
            matchClass = "token";
            phraseBonus = phraseAdjacencyBonus(qTokens, candidate.tokens);
          } else if (
            !isIri &&
            candidate.allowFuzzy &&
            candidate.field !== "vocabularyValues" &&
            !isNumericCode(candidate.value) &&
            qTokens.length === 1 &&
            !candidate.tokens.some((token) => /^\d+$/.test(token)) &&
            !/^\d+$/.test(qTokens[0]!) &&
            qTokens[0]!.length >= 4
          ) {
            const queryToken = qTokens[0]!;
            const maxDistance = queryToken.length >= 7 ? 2 : 1;
            if (
              candidate.tokens.some(
                (token) =>
                  fuzzyMatch(token, queryToken, maxDistance)
              )
            ) {
              matchClass = "fuzzy";
            }
          }
          if (!matchClass) continue;

          const match: SearchMatch = {
            field: candidate.field,
            ...(candidate.language !== undefined ? { language: candidate.language } : {}),
            value: candidate.value,
            matchClass,
            explanation:
              matchClass === "exact" && candidate.field === "preferredLabel"
                ? `Exact preferred term: ${candidate.value}`
                : candidate.explanationPrefix
          };
          const score =
            candidate.weight *
              MULTIPLIER[matchClass] *
              (matchClass === "token" ? 1 + phraseBonus : 1) +
            diacriticBonus;
          scoredMatches.push({ score, match });
        }
        if (scoredMatches.length === 0) continue;
        scoredMatches.sort((a, b) => b.score - a.score);
        const best = scoredMatches[0]!;
        const secondarySum = 0.15 * scoredMatches.slice(1).reduce((sum, item) => sum + item.score, 0);
        let composite = best.score + secondarySum;
        if (node.kind === "concept" && node.conceptType === "EntityType") composite += 10;
        if (node.conceptType === "BuiltIn" && best.match.matchClass !== "exact") composite *= 0.5;

        results.push({
          nodeId: node.id,
          label: node.label,
          qualifiedName: node.qualifiedName ?? null,
          domainId: node.domainId ?? null,
          kind: resultKind,
          layer: node.layer,
          group,
          score: Math.round(composite * 10000) / 10000,
          matches: scoredMatches.slice(0, 3).map((item) => item.match)
        });
      }

      results.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const rankA = MATCH_RANK[a.matches[0]?.matchClass ?? "fuzzy"];
        const rankB = MATCH_RANK[b.matches[0]?.matchClass ?? "fuzzy"];
        if (rankB !== rankA) return rankB - rankA;
        if (a.label.length !== b.label.length) return a.label.length - b.label.length;
        return a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0;
      });
      const visible = results.slice(0, limit);
      for (const result of visible) for (const match of result.matches) {
        const ranges = findHighlightRanges(match.value,qTrimmed);
        if (ranges.length) match.ranges = ranges;
      }
      return visible;
    }
  };

  indexCache.set(graph, index);
  return index;
}

export function searchCanonicalGraph(
  graph: CanonicalGraph,
  rawQuery: string,
  limit = 50,
  facets?: SearchFacets
): SearchResultItem[] {
  return createSearchIndex(graph).query(rawQuery, limit, facets);
}
