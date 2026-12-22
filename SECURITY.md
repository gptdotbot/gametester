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
- browser egress is restricted to allowlisted origins; private/loopback/metadata addresses are blocked for `https-url`;
- `static-dir` serving and artifact access enforce lexical + realpath containment;
- model/page content cannot navigate, evaluate code, run shell commands or read arbitrary files;
- secrets in URLs/headers/logs are redacted; `storageState` is never produced or packaged;
- inputs are always released on timeout, cancel, crash and unsafe navigation;
- MCP exposes a narrow typed surface (8 tools + 3 resource templates) and rejects traversal/unregistered artifacts.

## Out of scope (v0.1)

- Multi-tenant SaaS or remote/hosted deployments.
- Strong isolation from a malicious host OS (Chromium's own sandbox is the boundary).
- Signed ZIP packages.
- Physical Android/iOS device automation.
