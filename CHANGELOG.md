# Changelog

## Unreleased — OMP agent, secrets, build versioning, QA templates

### Added

- **P3**: local OMP analysis adapter (`src/policies/providers/omp-rpc.ts`) using `omp --mode json` with read-only file tools, streaming JSONL parsing, timeout/abort process-tree kill; Agent Studio analysis engine `OMP Agent`; reusable connections/model profiles in `agent-config.ts` and Studio UI; API keys moved to `secrets.json` (`SecretStore`, mode 0600) with automatic migration of legacy plaintext configs and `secretRef` indirection.
- **P4**: `OmpDecisionProvider` (`omp --mode rpc`, one persistent session per run, no browser, no silent model fallback) wired into the worker provider builder; `costUsd` computed from Agent Studio per-1M input/output/cache-read prices in both provider and executor, with `null`/unknown when prices are missing.
- **P5**: versioned project builds (`builds/<projectId>/vN`, prior build dirs and run snapshots untouched), project `archive` (default) vs explicitly confirmed permanent `delete`, desktop+mobile batch runs under one `batchId`, `GET /api/qa-templates` from `docs/qa-templates/*.md` with New Playtest goal auto-fill, and modular offline client sources under `src/ui/client/` composed into one CSP-safe bundle.

### Tests

- Added OMP JSON/RPC mock process tests (split frames, invalid frames, timeout, cancel/kill, schema errors, budget gate), OMP analysis and decision-pilot end-to-end tests, cost calculation tests, and Web UI API tests for templates, batches, builds/archive/delete and secret-store migration.

## Unreleased — review fixes (GT-01 … GT-08)

### Fixed

- **GT-01**: model `done:true` / empty plan no longer yields `passed` on its own; explicit replay/smoke routes and scenarios with `terminalPostcondition` are verified by an independent terminal postcondition, and unverified explore runs (including zero-action runs) close as `partial`.
- **GT-02**: uncaught `pageerror`, page crash, WebGL context loss and critical first-party asset/network failures become deduplicated, evidence-backed findings that affect the verdict. Policy-blocked third-party requests and `console.warn` are not game failures.
- **GT-03**: Chromium route handling now validates every HTTP(S) redirect hop manually (`route.fetch` with `maxRedirects: 0`, max 5 hops) before fetching, closing the redirect-hop egress bypass; allowlist boundaries are documented in `SECURITY.md` and `docs/security-threat-model.md`.
- **GT-04**: archived screenshot dedup is separated from the ephemeral current frame sent to models; duplicate observations keep a canonical archived evidence ref, and missing visual input is recorded as an explicit `environment_limited` limitation.
- **GT-05**: explicit `visual-only` (default), `assisted-readonly` and `fixture` observation modes; `visual-only` never sends `__GAME_QA_PROBE__` data to models. Bounded `proposedFindings` flow from provider → policy → executor → validator and are labeled separately from fixture self-reports.
- **GT-06**: decisions, real HTTP attempts (including 429/5xx retries) and token usage are tracked separately; the global model budget is checked before every HTTP request; hard wall-time deadlines propagate through `AbortSignal` to navigation, retries and postcondition polling with a bounded cleanup/finalization grace period.
- **GT-07**: `start_run` stores an immutable SQLite snapshot (manifest, target, scenario, resolved route steps/hash, profile, preset, permissions, static-dir build digest); workers and crash-recovery reporting execute only from that snapshot, and a changed static-dir build blocks the run (`build_changed`).
- **GT-08**: a single non-layout postcondition failure stays `observed_once` / `medium`; `confirmed` requires a repeated failure (N/M) or direct deterministic layout evidence. The validator also checks artifact registration and observation-frame/timeline linkage.

### Added

- Phase-aware readiness (`active` / `splash` / `error` / `blank` / `timeout`), batch replanning after meaningful screen changes, profile-managed `locale` (default `en-US`) and `audioMuted` (default `true`), streaming gzip timeline finalization with a disk size cap, and Vitest regression suites under `tests/regression/`.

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
