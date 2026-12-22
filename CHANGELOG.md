# Changelog

## 0.1.0 — 2026-12-23

Initial release (M0–M5 of the v0.1 plan).

### Added

- **M0**: Project setup (TypeScript strict ESM, Vitest, Node 24 engines), Zod contracts for manifest/action/observation/run/finding/timeline, CLI skeleton (`project validate`), Apache-2.0 license, docs skeleton, 4 self-licensed fixture games (`dom-menu-game`, `canvas-drag-puzzle`, `keyboard-arcade`, `webgl-camera-box`) with deterministic `?bug=` toggles and read-only `__GAME_QA_PROBE__`.
- **M1**: Target resolver (`static-dir` ephemeral loopback HTTP with SHA-256 build manifest, `local-url`, `https-url`), egress guard (origin allowlist, private/loopback/metadata blocking, DNS check, WebSocket guard), Chromium driver with clean contexts, desktop mouse/keyboard input, mobile CDP touch drag with `touchCancel`, coordinate/iframe/DPR transforms, readiness and postcondition evaluator, telemetry (console, pageerror, network, opt-in rAF/long-task/heap/WebGL context loss), smoke and replay policies, sample manifest + routes.
- **M2**: SQLite RunStore (WAL, batches/runs/findings/artifacts, idempotency + payload hash, profile-scoped lease + generation fencing, crash recovery), budget tracker, state machine invariants, append-only timeline recorder (gzip), screenshot manager (dHash + masked hash, JPEG thumbnails, critical PNGs, dedup, disk quota), evidence validator, six-section Turkish markdown report, JSON exporter, allowlisted atomic ZIP packager with `checksums.sha256`, durable worker, CLI commands (`worker start`, `run`, `status`, `cancel`, `report`, `export`), short soak script.
- **M3**: Narrow stdio MCP server (stdout JSON-RPC only), 8 typed tools (`list_projects`, `describe_project`, `start_run`, `get_run`, `list_findings`, `get_artifact`, `cancel_run`, `export_report`) with standard error codes, resource templates and URI validation (`playtest://runs/...`), forbidden traversal/unregistered artifact handling.
- **M4**: ModelProvider interface, deterministic offline FakeProvider, OpenAI-compatible adapter (local default, opt-in external, timeout, 429 Retry-After, 5xx backoff, token usage with `costUsd: null`), bounded ExplorePolicy with memory summary and strict Action schema validation, prompt-injection wrapping, confidence gating, StuckDetector with masked perceptual hash and recovery ladder (alternative input → reload → blocked/inconclusive).
- **M5**: Lint/hygiene script, license allowlist check, CycloneDX SBOM script, CI workflow (Node 24, lint/typecheck/build/test/license + 2-minute soak), README, architecture/input-contract/threat-model/quickstart docs, example report, CHANGELOG.

### Security

- No arbitrary navigation, `evaluate`, shell, CDP passthrough or raw file access from model/policy/MCP input.
- Secrets redacted in URLs, headers, logs and text; `storageState` never created or packaged.
- Guaranteed input release on timeout, cancel, crash and unsafe navigation.

### Known limitations

- Mobile profiles are Chromium emulation, not physical devices.
- No web dashboard, Streamable HTTP MCP, native mobile drivers, Teach-and-Replay or webhooks in v0.1.
- ZIP packages are checksummed but not signed.
