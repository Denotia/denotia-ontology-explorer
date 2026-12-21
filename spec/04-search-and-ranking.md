# 04 — Search and Ranking Specification

## 1. Objectives
Global search (`REQ-SRH-001`..`007`) must let both business users (searching natural terms, synonyms, verbalizations, or localized Polish/regional terms) and technical users (searching dotted qualified names, `DATASET.field`, IRIs, or rule IDs) find the right target in $<150\text{ ms}$ p95 (`contracts/performance-budgets.json`) with **100% deterministic ranking** and **explicit match explanations** (`contracts/search-result.schema.json`).

---

## 2. Indexed Corpus & Field Weights
Every searchable canonical node produces a `SearchDocument` inside `workspace.worker.ts`:

| Field Key | Source in Canonical Graph | Base Weight | Notes |
|---|---|---|---|
| `preferredLabel` | Glossary preferred term / `displayName` / humanized concept name | `100` | Highest-priority human label |
| `qualifiedName` | `example.lease.lease`, `Flight.operated_by`, `AIRPORT.code` | `95` | Tokenized on `.`, `_`, `:`, `/`, and camelCase boundaries |
| `localName` | Concept `concept`, Relationship `name`, Dataset/Field/Metric `name` | `90` | Exact short identifier |
| `synonyms` | Glossary `synonyms[]` + `ai_context.synonyms[]` | `80` | Explains `"matched synonym: <value>"` |
| `profileTerms` | Profile `labels[lang]` + `local_terms[lang][]` | `78` | Explains `"matched profile term [<lang>]: <value>"` |
| `vocabularyValues` | Governing `VocabularyValue.value` / code | `65` | Explains `"matched vocabulary value: <value>"` |
| `iri` | Raw QName (`foaf:Person`) and expanded IRI | `60` | Exact / prefix match only (no fuzzy matching on URLs) |
| `verbalizes` | `OntologyRelationship.verbalizes[].raw` (stripped of `{}` braces) | `55` | Explains `"matched verbalization"` |
| `definition` | Glossary `definition` + Ossie `description` + Profile `local_definition` | `35` | Token/phrase match with snippet window |
| `aiExamples` | `ai_context.instructions` + `ai_context.examples[]` | `25` | Explains `"matched AI context"` |

*Built-in concepts (`String`, `Integer`, `Any`, etc.) receive a `0.5x` category multiplier unless the query is an exact match, preventing built-in types from crowding domain concepts.*

---

## 3. Normalization & Tokenization Pipeline
To support enterprise models with dotted namespaces (`example.asset.asset`), camelCase (`CancelationReason`), SQL names (`ASSET_CATALOG.title`), and multilingual diacritics (`Wynajmujący`, `Załącznik`, `Łódź`), normalization runs identically at index and query time:

1. **Unicode Normalization:** Apply NFC normalization; preserve an original-diacritic surface form for exact/highlight spans AND compute an ASCII-folded shadow form (`ą→a, ć→c, ę→e, ł→l, ń→n, ó→o, ś→s, ź→z, ż→z`, plus general Unicode NFD combining-mark stripping) so searching `"wynajmujacy"` or `"lodz"` matches `"Wynajmujący"` and `"Łódź"`.
2. **Compound Identifier Splitting:** Split tokens on whitespace, `.`, `_`, `-`, `/`, `:`, AND camelCase transitions (`CancelationReason` → `["cancelation", "reason"]`, while keeping `"cancelationreason"` as a joined token).
3. **Highlight Span Preservation:** Record `[startOffset, endOffset]` UTF-16 code-unit intervals on the original unmodified field string (`contracts/search-result.schema.json`) so UI highlighting never corrupts text or diacritics.

---

## 4. Four-Tier Match Classes & Scoring Formula
For each candidate field $f$ with base weight $W_f$, evaluate match classes in strict priority order (`matchClass` in `contracts/search-result.schema.json`):

1. **`exact` (`multiplier = 4.0`):**
   - Query equals the entire field value (case-insensitive; exact diacritic match receives `+5` bonus over ASCII-folded exact match).
2. **`prefix` (`multiplier = 2.5`):**
   - Query (length $\ge 2$) is a prefix of the full field value or of a leading identifier segment (e.g., `"leas"` matches `"Lease"` and `"example.lease.lease"`).
3. **`token` (`multiplier = 1.6`):**
   - All query tokens match complete normalized tokens within the field (with `+15%` phrase-adjacency bonus when tokens appear consecutively in order).
4. **`fuzzy` (`multiplier = 0.75`):**
   - Enabled only for tokens of length $\ge 4$ (edit distance $\le 1$ for length $4..6$, edit distance $\le 2$ for length $\ge 7$). Never applied to `iri` or numeric codes.

**Composite Score & Deterministic Tie-Breaking:**
$$\text{Score}(d, q) = \max_{f} \left( W_f \cdot M_{\text{class}}(f, q) \right) + 0.15 \sum_{f' \neq f^*} W_{f'} \cdot M_{\text{class}}(f', q) + B_{\text{boost}}(d)$$
where structural boost $B_{\text{boost}}(d)$ awards `+10` to `EntityType` concepts over `ValueType` leaf wrappers when text scores are otherwise equal.

**Strict Tie-Breaker Order (Guarantees `REQ-SRH-007` Determinism):**
1. Higher `score` (rounded to $10^{-4}$),
2. Better top `matchClass` (`exact` > `prefix` > `token` > `fuzzy`),
3. Shorter `preferredLabel.length` (so `"Lease"` always outranks `"Lease Event"` and `"Lease Amendment"` on query `"Lease"`),
4. Lexicographical ascending `nodeId`.

---

## 5. Result Grouping, Facets & Match Explanation Rules
- **Result Groups (`REQ-SRH-003`):**
  1. `Business Concepts` (`EntityType`, `ValueType`)
  2. `Relationships` (`OntologyRelationship`)
  3. `Vocabulary & Glossary Terms` (`GlossaryTerm`, `Vocabulary`, `VocabularyValue`, `ExternalStandard`)
  4. `Metrics & Derivations` (`Metric`, `DescriptiveDerivation`, `BusinessRule`)
  5. `Logical Datasets & Fields` (`Dataset`, `Field`, `PhysicalRelation`)
- **Glossary Target Consolidation:** When a `GlossaryTerm` designates a `Concept` without a narrowing `relationship` (e.g., `Term: "Asset Unit"`, `synonym: "Resource"` → concept `example.asset.unit`), matching the synonym surfaces the **Concept** directly in `Business Concepts` with `matches: [{ field: "synonyms", value: "Resource", matchClass: "exact", ranges: [[0, 8]] }]` so users land straight on the rich Concept view rather than an isolated glossary stub. Relationship-narrowed glossary terms (e.g., `Asset ID` → `example.asset.asset.asset_id`) link directly to the concept with that relationship focused.
- **Combinable Facet Filters (`REQ-SRH-005`):**
  - `domain` (multi-select OR within facet, AND across facets),
  - `layer` (`ontological | logical | physical | companion`),
  - `kind` (`EntityType | ValueType | OntologyRelationship | Metric | Dataset | Field | Vocabulary | ...`),
  - `profile` (`global | pl | ...`),
  - `documentId`,
  - `status` (`mapped | unmapped | has_diagnostics | curated | working_draft`).
