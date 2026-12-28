# Contributing to Denotia Ontology Explorer

Thank you for contributing to **Denotia Ontology Explorer**! This repository contains the
local-first viewer, validation/canonicalization engine, CLI checker, and browser-safe
format converters built for Apache Ossie.

Before opening a pull request, please read [AGENTS.md](./AGENTS.md) and our
[Code of Conduct](./CODE_OF_CONDUCT.md).

## Developer Certificate of Origin (DCO)

By submitting a contribution, you certify that you have the right to submit it under
the [Apache License, Version 2.0](./LICENSE) by adding a `Signed-off-by:` line to each
commit message:

```sh
git commit -s -m "feat: add concise description"
```

```text
Signed-off-by: Your Name <you@example.com>
```

## Local Development Setup

Requires Node.js 24 or newer:

```sh
npm install
npm run dev
```

## Required Quality Gates

Every pull request must keep these checks passing:

```sh
npm run check                  # typecheck + lint + unit + catalog + verify:harness + build
npx playwright install chromium # Linux/Windows; macOS uses system Google Chrome automatically
npm run test:e2e               # offline, zero-egress, strict CSP & WCAG 2.2 AA
npm run workspace:check -- fixtures/ossie-flights
```

### Spec, Schema, and Traceability Rules

- **Pure core boundary:** Keep `packages/core/**` and `packages/converters-local/**`
  free of `react`, `react-dom`, `cytoscape`, `zustand`, and DOM globals.
- **Offline schemas:** After modifying `scripts/sync-schemas.mjs`, `contracts/*.schema.json`,
  or `packages/core/src/schemas/`, regenerate CSP-safe standalone validators with:
  ```sh
  npm run schemas:sync
  ```
  Never edit `packages/core/src/schemas/compiled-validators.js` manually.
- **Traceability:** Tag new/updated tests with `[REQ-XXX-NNN]`, update
  [TRACEABILITY.md](./TRACEABILITY.md), and run `npm run manifest:update` whenever you
  modify tracked docs, specs, ADRs, contracts, acceptance features, or `.github/` files.
- **No silent data loss / no hallucination:** Preserve unknown fields, exact line/column
  provenance, and explicit non-inference labels (`"No definition declared"`,
  `"Source system not declared"`).
- **Accessibility & parity:** Graph views must keep 1:1 parity with accessible HTML
  tables ([ADR-003](./adr/ADR-003-graph-plus-table.md)) and pass `axe-core` WCAG 2.2 AA checks.

## Reporting Bugs & Security Issues

- Use GitHub Issues for bugs, schema compatibility reports, and feature proposals.
- For security vulnerabilities, **do not** open a public issue — follow [SECURITY.md](./SECURITY.md).
