# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `0.1.x` (latest release) | Yes |

## Security Architecture Highlights

Denotia Ontology Explorer is designed as a **100% local-first, zero-egress** browser
application:

- Strict Content Security Policy (`default-src 'self'; connect-src 'self'; script-src 'self'`)
  with pre-compiled offline Ajv Draft 2020-12 validators (no `unsafe-eval`, no remote `$ref` fetches).
- Client-side ZIP extraction enforces file count (`2,000`), uncompressed size (`100 MiB`),
  and path-traversal (`..`) protections.
- Imported YAML/JSON strings are never rendered with `dangerouslySetInnerHTML`; external
  links are restricted to `http:` and `https:`.

## Reporting a Vulnerability

If you discover a security vulnerability (for example: CSP bypass, unexpected network
egress, XSS via imported YAML/JSON, ZIP bomb / path-traversal bypass, or prototype
pollution), **please do not file a public GitHub issue**.

Instead:
1. Use **GitHub Private Vulnerability Reporting** (`Security` tab → `Report a vulnerability`)
   on the repository once published, or contact the maintainers directly at
   `info@denotia.io`.
2. Include a minimal reproduction fixture, expected vs. actual behavior, and impact.
3. We aim to acknowledge reports within **5 business days** and coordinate disclosure
   once a fix is ready.
