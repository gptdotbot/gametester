# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | Yes |

## Reporting a vulnerability

Please report security issues privately to the repository maintainers (for example via a private security advisory on the hosting platform). Do not open a public issue with exploit details before a fix is available.

Include:
- affected version/commit,
- reproduction steps or a proof of concept,
- impact assessment,
- any suggested mitigation.

## Scope and security properties

AI Game Playtest v0.1 is a local-only gameplay QA runner. Its security model is documented in [docs/security-threat-model.md](docs/security-threat-model.md). Key properties we care about:

- targets must be declared in a validated manifest;
- browser egress is restricted to allowlisted origins (origin-level, not a path/method/content firewall): every HTTP(S) request and every redirect hop is validated, redirects are followed manually with `maxRedirects: 0` (max 5 hops), WebSocket connections are origin-checked, and private/loopback/metadata addresses are blocked for `https-url` on every hop;
- `start_run` stores an immutable run snapshot (manifest, target, scenario, resolved route steps/hash, profile, preset, permissions, static-dir build digest) in SQLite; workers and crash-recovery reporting execute only from that snapshot, and a changed static-dir build blocks the run;
- `static-dir` serving and artifact access enforce lexical + realpath containment;
- model/page content cannot navigate, evaluate code, run shell commands or read arbitrary files;
- secrets in URLs/headers/logs are redacted; `storageState` is never produced or packaged;
- inputs are always released on timeout, cancel, crash and unsafe navigation;
- MCP exposes a narrow typed surface (8 tools + 3 resource templates) and rejects traversal/unregistered artifacts.

See [docs/security-threat-model.md](docs/security-threat-model.md) for the exact boundaries and residual risks of the egress allowlist (for example: an allowlisted origin can still proxy or mirror disallowed content, DNS rebinding TOCTOU cannot be fully eliminated, and `data:`/`blob:`/`about:` page-internal resources are permitted).

## Out of scope (v0.1)

- Multi-tenant SaaS or remote/hosted deployments.
- Strong isolation from a malicious host OS (Chromium's own sandbox is the boundary).
- Signed ZIP packages.
- Physical Android/iOS device automation.
