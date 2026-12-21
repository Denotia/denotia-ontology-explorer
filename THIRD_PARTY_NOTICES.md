# Third-Party Notices

Denotia Ontology Explorer is licensed under the [Apache License, Version 2.0](./LICENSE).
Below is a summary of third-party licenses derived from `package-lock.json` at the
initial `v0.1.0` open-source publication. Run `npx license-checker --production --summary`
after installing dependencies to refresh this inventory before cutting a release.

## Direct Runtime Dependencies

| Package | Version | License | Notes |
|---|---|---|---|
| `elkjs` | `^0.11.1` (`0.11.1`) | **EPL-2.0** | Eclipse Layout Kernel (JavaScript build). Used as an unmodified dependency for off-main-thread graph layout inside Web Workers. Any modifications to ELK source code itself must be made available under EPL-2.0. |
| `yaml` | `^2.7.0` | ISC | YAML v2 CST/AST parser with source line/column tracking. |
| `@noble/hashes` | `^2.4.0` | MIT | Pure JS SHA-256 hashing. |
| `ajv` | `^8.17.1` | MIT | Offline JSON Schema Draft 2020-12 standalone validation. |
| `ajv-formats` | `^3.0.1` | MIT | Format validators for Ajv. |
| `fflate` | `^0.8.2` | MIT | Safe client-side ZIP extraction. |
| `cytoscape` | `^3.35.0` | MIT | Interactive graph canvas rendering. |
| `react` | `^19.0.0` | MIT | UI runtime. |
| `react-dom` | `^19.0.0` | MIT | DOM bindings for React. |
| `react-router` | `^7.18.7` | MIT | Client-side routing and viewport history. |

## Lockfile License Distribution (Pre-Split Audit)

- `MIT`: 295 packages
- `Apache-2.0`: 22 packages
- `ISC`: 16 packages
- `BSD-2-Clause`: 8 packages
- `BSD-3-Clause`: 4 packages
- `EPL-2.0`: 1 package (`elkjs`, runtime)
- `MPL-2.0`: 2 packages (`axe-core`, `@axe-core/playwright` — `devDependencies` only)
- `BlueOak-1.0.0`: 2 packages (`@isaacs/nonrecursive-glob-match`, `minimatch` — `devDependencies` only)
- `Python-2.0`: 1 package (`argparse` — `devDependencies` only)
- `CC-BY-4.0`: 1 package (`caniuse-lite` — build/dev tooling)
- `MIT-0`: 1 package

No `GPL`, `AGPL`, `LGPL`, or `SSPL` dependencies are present in the lockfile.

## Vendored Specifications & Fixtures

- **Apache Ossie** (`Apache-2.0`): `packages/core/src/schemas/ossie/`, `fixtures/ossie-flights/`,
  `fixtures/ossie-foaf/`, and `fixtures/ossie-sap-bp/`. See [NOTICE](./NOTICE).
