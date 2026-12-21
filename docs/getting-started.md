# Getting Started

## Requirements

- Node.js 24 or newer
- A browser with support for modern JavaScript and Web Workers

## Start the application

From the repository root:

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite. The app is local-first and does not require an account or remote service.

## Open a sample workspace

Choose a bundled workspace from the import dialog. Bundled samples include Apache Ossie ontologies and semantic models, plus companion governance artifacts where applicable.

## Import your own workspace

Open **Import** and choose one of:

- Multiple YAML or JSON files
- A directory
- A ZIP archive

Preserving relative paths matters: keep ontology, semantic model, mapping, and companion files in the same folder structure supplied by the source workspace. ZIP extraction and browser processing remain local.

Import limits:

- Up to 2,000 YAML/JSON files
- 100 MiB uncompressed
- UTF-8 YAML or JSON

A malformed file is reported in diagnostics without discarding valid files from the rest of the workspace.

## Navigate

- Select a circle in the concept map or a name in the guide to open its inspector.
- Use **Graph**, **Split**, or **Table** in the view controls.
- Press `/` or `Ctrl/Cmd+K` to open search.
- Use the browser Back and Forward buttons to revisit concepts; the app restores the saved graph view where available.
- Use **Pin** to add up to four concepts to the comparison tray.

## Inspect evidence

The right inspector separates definition-oriented information from normalized machine data:

- **Definition** shows readable declarations, relationships, rules, profiles, mappings, and source provenance.
- **Canonical IR** shows resolved canonical nodes and edges.

Follow a provenance badge to read the original YAML or JSON source at the exact location.

## Export

Use **Export / Share** to download or copy:

- SVG or PNG projections
- CSV or JSON projections
- A deep link
- `llms.txt` or `llms-full.txt` agent context

Deep links store view state and workspace identity, not uploaded source. Reopen the same workspace files before following a local deep link.
