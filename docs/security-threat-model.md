# Security Threat Model (v0.1)

## 1. Assets and Trust Boundaries

- **Trusted:** local user, manifest file (registered project), CLI/MCP client, worker, SQLite database, run directory.
- **Untrusted:** target game's DOM text, canvas/OCR content, console logs, probe values, network responses, model output, external URLs, URIs/arguments from the MCP client.
- **Boundaries:** browser `BrowserContext` (clean, no personal profile), worker process, MCP stdio channel, HTTP(S) egress, filesystem (escaping the run directory is forbidden).

## 2. Threats and Mitigations

| # | Threat | Mitigation | Evidence / Test |
|---|---|---|---|
| T1 | Navigating outside manifest targets / arbitrary URL navigation | Only manifest targets are resolved; `ActionSpec` schema has no `navigate`; `context.route` manually fetches HTTP(S) with `maxRedirects: 0` and validates EVERY hop (plus a 5-hop cap, malformed-Location and missing-Location rejection) before fetching it, so Chromium never auto-follows redirects; WebSocket upgrades are origin-checked; `assertSafeLocation` verifies origin | `tests/unit/contracts.spec.ts`, `tests/security/egress.spec.ts`, `tests/e2e/explore.spec.ts` (navigate attempt), `tests/regression/gt03-07.spec.ts` (redirect canary: disallowed hop never receives a request; same-origin hop succeeds) |
| T2 | SSRF: private IP / loopback / cloud metadata | For `https-url`, private IPv4 (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 0/8, 100.64/10, multicast/reserved) and IPv6 (::1, fc00::/7, fe80::/10, ::ffff:mapped, multicast) are blocked; literal private IPs are blocked even if allowlisted; hostnames are checked via DNS `lookup` (fail-closed) on EVERY request and redirect hop; `localhost`, `.local`, `.internal`, and `metadata.google.internal` are forbidden | `tests/security/egress.spec.ts`, `tests/regression/gt03-07.spec.ts` (redirect-hop canary) |
| T3 | Accessing other local ports via `local-url` | Only the exact `scheme://host:port` origin in the manifest is permitted; any other port/host is blocked | `tests/security/egress.spec.ts` |
| T4 | Path traversal / symlink escape (`static-dir`, artifact reads) | `safeJoin` rejects absolute/drive/NUL/`..`; `safeRealPath` enforces `realpath` + root containment; static server decodes and rejects `%2e%2e`; symlinks escaping root are excluded from the build manifest and return 403 | `tests/security/paths.spec.ts`, `tests/security/static-server.spec.ts` |
| T5 | Reading local files via `file://` | `static-dir` always uses an ephemeral loopback HTTP server; lint forbids `file://` in `src` | `tests/security/egress.spec.ts` (`file:` scheme block), `npm run lint` |
| T6 | Prompt injection (in-game text / model output) | DOM text/probe are wrapped in `<UNTRUSTED_GAME_OBSERVATION>` with closing tags escaped; model output runs only if it passes the Zod `ActionSpec` schema; no `navigate`/`evaluate`; low-confidence fallback; no URL/shell execution | `tests/security/prompt-injection.spec.ts`, `tests/unit/policies.spec.ts`, `tests/e2e/explore.spec.ts` (inject=1 and malicious model) |
| T7 | Secret/PII leakage (logs, URLs, ZIP) | URL query params matching token/key/password/session/sig/code are redacted; `Authorization/Cookie/Set-Cookie/X-Api-Key` headers are redacted; JWT/Bearer/key=value text masking; `storageState` is never created and excluded from ZIP allowlist; secret scanning in lint | `tests/security/redaction.spec.ts`, `tests/contract/packager.spec.ts`, `tests/e2e/runs.spec.ts` (ZIP entries) |
| T8 | Reading unregistered artifacts / arbitrary file paths | `get_artifact` and resource reads require a `(run_id, artifact_id)` SQLite record + `safeRealPath`; raw paths are rejected; invalid/unregistered IDs and `../` return `forbidden` | `tests/e2e/mcp.spec.ts`, `tests/e2e/runs.spec.ts` |
| T9 | Stuck input (timeout/cancel/crash) | `DesktopInput`/`TouchCdpInput` send `mouse.up`/`keyboard.up`/`touchCancel` on any error/abort; `driver.perform` catches and calls `releaseInputs`; executor `finally` cleanup | `tests/unit/inputs.spec.ts`, `tests/e2e/driver.spec.ts` (touchcancel), `tests/e2e/runs.spec.ts` (cancel) |
| T10 | Concurrent workers on the same profile / race condition | SQLite transaction profile lock + `lease_generation` fencing; abort on failed renew; `interrupted` after expiry | `tests/contract/store.spec.ts`, `tests/e2e/worker.spec.ts` (SIGKILL) |
| T11 | Malicious downloads / popups / dialogs | `acceptDownloads: false`; new pages are closed; `dialog` events dismissed; service workers blocked | `src/drivers/chromium/chromium-driver.ts` (code review; limited automated test coverage) |
| T12 | Data exfiltration to an external model endpoint | `openai-compat` accepts public endpoints only with `allowExternalModel: true`; local/private by default; API key read from env and never logged | `tests/e2e/explore.spec.ts` |
| T13 | Resource exhaustion (disk/memory/run) and registry tampering mid-queue | Wall/action/model/artifact/idle budgets; screenshot quota; ZIP allowlist; soak test RSS and artifact caps; immutable `run_snapshots` row written atomically with the run at `start_run` (workers and crash recovery read only the snapshot; static-dir build hash change blocks the run with `build_changed`) | `tests/unit/budget.spec.ts`, `tests/e2e/runs.spec.ts` (tiny quota), `tests/e2e/soak.spec.ts`, `tests/regression/gt03-07.spec.ts` (snapshot immutability, build hash change) |
| T14 | Fabricated evidence / false attribution | `validateFindings` checks runId match + at least one valid evidence reference, and when relation data is present also checks artifact registration, timeline `observation.captured` membership and artifact-to-observation-frame linkage; otherwise downgrades to `hypothesis`/`low` or rejects | `tests/unit/validator.spec.ts`, `tests/regression/gt01-02-08.spec.ts` |

## 3. Egress allowlist boundaries

- **Origin-level allowlist, not a content firewall.** Only exact `scheme://host:port` origins listed in the manifest are allowed; paths, methods, headers, request bodies and response content are not filtered. An allowlisted origin can still proxy, mirror or stream content from other origins.
- **Redirect hops are checked manually.** For every HTTP(S) request the Chromium route handler calls `route.fetch({ maxRedirects: 0 })`, validates the current URL with the egress policy (including DNS for `https-url`) BEFORE fetching, and follows at most 5 hops itself. Any disallowed hop aborts the route with `blockedbyclient` and emits `network.blocked_by_policy` (`redirect_<reason>`); malformed/missing `Location` yields `invalid_redirect`, and exceeding 5 hops yields `too_many_redirects`. Chromium never sees a 3xx response it could auto-follow. 307/308 preserve method and body; 303 and 301/302 after POST switch to GET without body.
- **WebSockets** are restricted to the same origin allowlist (`ws_origin_not_allowed` closes with 1008).
- **Page-internal schemes.** `data:`, `blob:` and `about:` requests continue without network egress and are permitted; they cannot reach a remote host by themselves.
- **Downloads, popups and dialogs** are blocked (`acceptDownloads: false`, popups closed, dialogs dismissed, service workers disabled); there is no navigation action in the action schema.

## 4. Residual Risks (v0.1)

- The Chromium engine and the game itself execute untrusted code; sandboxing relies on Chromium's own sandbox and the loopback HTTP server. Host-level container/VM isolation is out of scope for v0.1.
- The egress allowlist is origin-level: an allowlisted origin can still proxy or mirror content, and allowed paths/methods are not restricted.
- For `https-url`, DNS checks happen before each fetch in the route handler; against TOCTOU, DNS rebinding occurring between the check and the browser's actual resolution cannot be completely eliminated. For high-security targets, use only on trusted networks.
- Page-internal `data:`/`blob:` resources are allowed by design and are not inspected for content.
- Run snapshots freeze the manifest/scenario/route at `start_run`; they do not freeze the static-dir file contents, so a changed build is detected by digest and blocked rather than executed.
- When `allowExternalModel: true` is set, the `openai-compat` provider sends screenshots and DOM summaries to an external service; this is an explicit user decision.
- Prompt injection is structurally neutralized (schema + action constraints), though harmless but wrong actions produced by a model (e.g., tapping the wrong place) can degrade run quality; `blocked`/`partial` verdicts reflect this.
- Visual review (`UX_review`) is not automated; fixtures report candidates via `probe.visualIssues`, while real games require human or VLM review.
- The ZIP archive includes checksums but is not cryptographically signed.
