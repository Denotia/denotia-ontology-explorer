# CLI Manual

The workspace checker uses the same core parser, validators, and canonicalizer as the browser app.

## Check a workspace

```sh
npm run workspace:check -- fixtures/ossie-flights
```

The target can be a YAML/JSON file or a directory:

```sh
npm run workspace:check -- fixtures/property-lease/model.yaml
npm run workspace:check -- fixtures/property-lease
```

Directories are scanned recursively. Hidden directories and `node_modules` are skipped.

## Terminal output

Successful checks print:

- Document, canonical node, and edge counts
- Warning count
- A short workspace summary

Diagnostics print as `relative/path/file.yaml:line:column` with the severity, rule ID, message, source line, and caret underline.

The CLI exits with `0` when no fatal or error finding exists. It exits with `1` for fatal or error findings.

## JSON output

```sh
npm run workspace:check -- fixtures/property-lease --json
```

JSON output starts with `diagnostics`, followed by `ok`, `target`, `stats`, `summary`, and `canonicalGraph`. This order makes it possible to inspect errors before reading a large canonical graph.

Example consumers can use `jq`:

```sh
npm run workspace:check -- fixtures/ossie-flights --json | jq '{ok, diagnostics, stats}'
```

The CLI does not make network requests or modify the source files.
