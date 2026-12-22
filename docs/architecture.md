# Architecture

## 1. Components

```text
CLI (commander) ─┐
                 ├─► PlaytestService ──► RunStore (SQLite WAL, node:sqlite)
MCP (stdio) ─────┘         │
                           ├─► Project registry (validated manifest copies)
                           ├─► Report/validator/exporter/packager
                           └─► Queue (batches, runs)

Worker process (separate OS process)
  └─ startWorker loop
       ├─ recoverExpiredLeases()  → interrupted / partial / worker_lost
       ├─ claimNextRun(owner, ttl) → profile lock + lease_generation++
       └─ executeRun()
            ├─ resolveTarget() → static-dir ephemeral HTTP | local-url | https-url
            ├─ ChromiumDriver (playwright)
            │    ├─ BrowserContext (fresh, acceptDownloads:false, serviceWorkers:block)
            │    ├─ context.route egress guard + routeWebSocket guard
            │    ├─ DesktopInput / TouchCdpInput (CDP)
            │    ├─ readiness + postcondition evaluator
            │    ├─ TelemetryCollector (console, pageerror, network, perf)
            │    └─ ScreenshotManager (dHash, masked hash, dedup, quota)
            ├─ PlayPolicy: smoke | replay | explore(+provider)
            ├─ BudgetTracker + State machine invariants
            ├─ TimelineRecorder (JSONL → gzip)
            ├─ validateFindings (evidence universe)
            └─ writeRunExports → report.md, findings.json, manifest.json, metrics.json
```

Single package / modular monolith: CLI and MCP share the same `PlaytestService` class. Browser work never runs inside the CLI/MCP process; it runs only in the worker. That way, runs continue even if the CLI or MCP session closes.

## 2. Module Map

| Module | Responsibility |
|---|---|
| `src/contracts/*` | Zod schemas: manifest, action, observation/postcondition, run, finding, timeline, error codes |
| `src/security/egress.ts` | Origin allowlist, private/loopback/metadata IPv4/IPv6 blocking, DNS rebinding check |
| `src/security/paths.ts` | Lexical + realpath containment, ID formats |
| `src/security/redaction.ts` | URL query/credential, header, JWT/Bearer/key=value redaction |
| `src/security/policy.ts` | Prompt-injection wrapping, reload permission, delivery allowlist |
| `src/target/*` | `static-dir` ephemeral HTTP server + SHA-256 build manifest; target resolution |
| `src/drivers/driver.ts` | `BrowserDriver` interface |
| `src/drivers/chromium/*` | Chromium driver, coordinate conversion, desktop/CDP touch, readiness, telemetry |
| `src/policies/*` | Smoke/replay/explore policies, stuck detector, model providers |
| `src/runner/store.ts` | SQLite schema, batch/run/finding/artifact CRUD, idempotency, lease/fencing, recovery |
| `src/runner/state-machine.ts` | Transition table and verdict/stopReason invariants |
| `src/runner/budget.ts` | Monotonic wall clock, action/model/artifact/idle budgets |
| `src/runner/executor.ts` | Run orchestration: observe → decide → perform → postcondition → evidence → export |
| `src/runner/worker.ts` | Persistent worker loop, heartbeat, cancel poll, crash recovery |
| `src/runner/service.ts` | Shared CLI/MCP domain service, registry, artifact access, export |
| `src/evidence/*` | Timeline recorder, screenshot manager, allowlist ZIP packager |
| `src/report/*` | Evidence validator, 6-section markdown report, JSON exporter |
| `src/cli/index.ts` | `gameplay-qa` commands |
| `src/mcp/*` | stdio MCP server, 8 tools, 3 resource templates |

## 3. Run Lifecycle

```text
queued → preparing → running → collecting → completed
   │          │          │          │
   └──────────┴──────────┴──────────┴──► cancelled (user_cancel)
              │          │
              │          └──────────────► blocked (stuck_limit, inconclusive)
              └─────────────────────────► failed (harness_error / target_unreachable / unsafe_navigation)
                                         interrupted (worker_lost, partial)
```

Rules (`state-machine.ts`):
- Every terminal run must carry a `stopReason`; `completed|blocked|failed` must carry a `verdict`.
- `passed` can only occur with `completed` + `goal_completed|time_limit|budget_limit`. `harness_error`, `unsafe_navigation`, `target_unreachable`, `worker_lost`, `user_cancel`, and `stuck_limit` can never be `passed`.
- `time_limit` alone is not `failed`: if there are no confirmed findings, it is `partial`.
- `blocked` is never `failed` (getting stuck is not labeled as a game bug; it is `inconclusive`).

Verdict derivation (`executor.ts`):
- `goal_completed`: `failed` if any `confirmed` finding exists; `partial` if any `observed_once | UX_review | environment_limited | harness_error` finding exists; otherwise `passed`.
- `time_limit | budget_limit`: `failed` if `confirmed` exists, otherwise `partial`.
- Provider error: `completed` + `partial` + `harness_error` + `environment_limited` finding; browser evidence is preserved.
- Worker loss: `interrupted` + `partial` + `worker_lost`.

## 4. Lease and Fencing

- Each run has `lease_owner`, `lease_generation`, and `lease_expires_at`.
- Inside the `claimNextRun` transaction: if another run has an active lease for the same `profile_id`, the candidate is skipped (one active worker per profile). `lease_generation` is incremented by 1.
- While running, the executor periodically calls `renewLease(runId, owner, generation)`; if `changes != 1`, the lease was lost and work is aborted via `AbortController`.
- If a worker dies, its lease expires within the TTL; a new worker marks the run `interrupted`/`partial`/`worker_lost` via `recoverExpiredLeases()` and generates `report.md`.
- `requestCancel`: marks a `queued` run `cancelled` immediately; sets `cancel_requested=1` on an active run; the worker/executor aborts, runs `releaseInputs()`, and records `action.result` with `error:"aborted"` and `run.stopped` with `user_cancel`.

## 5. Evidence Chain

1. `driver.observe()` → PNG screenshot, DOM text (untrusted, 2000 chars), probe snapshot, viewport.
2. `ScreenshotManager` → 64-bit dHash + viewport-masked dHash + 32×32 pixel sample; 640px JPEG thumbnail; full PNG at critical moments; perceptual dedup (hamming ≤ 2); on quota overflow, new images are dropped and `droppedCount` increases.
3. `TimelineRecorder` → each event is a single-line JSON record (`schemaVersion:1`, monotonic `seq`/`tMs`). Finalized as `timeline.jsonl.gz`.
4. `action.intent` → `action.result` (`observationBefore`, `observationAfter`, `postcondition`, `error`).
5. Postcondition failure → `observed_once` finding; if the same postcondition passes on a later step it remains `observed_once` (transient), otherwise it escalates to `confirmed`. A critical full PNG is captured.
6. `validateFindings`: every finding must belong to the same run and include at least one valid `obs_*`, `art_*`, or `seq:<n>` reference. Missing/invalid evidence → downgraded to `hypothesis` + `low` confidence. Findings from another run are rejected.
7. `writeRunExports` → `report.md` (6 sections), `findings.json`, `manifest.json`, `metrics.json`.
8. `packageRun` → `checksums.sha256` + allowlist ZIP (`storageState`, secrets, and DB are never included); `temp → rename`.

## 6. MCP Surface

- 8 tools, advertised with JSON Schema `inputSchema` and validated at runtime with Zod.
- Error response: `{ isError: true, structuredContent: { code, message } }`. Codes: `invalid_input`, `unknown_target`, `forbidden`, `conflict`, `budget_exhausted`, `worker_unavailable` (plus `internal_error` for unexpected errors).
- Resource URIs use `playtest://runs/...`; `..`, `%2e%2e`, `%2f`, `%5c`, `\`, invalid IDs, and unregistered artifacts return `forbidden`.
- `get_artifact` operates strictly via `(run_id, artifact_id)` SQLite records; raw file paths are never accepted. No preview for ZIPs; images ≤256 KiB return a data URI preview; resource reads are capped at 2 MiB.
- The MCP process is not a worker; the worker is a separate process. `start_run` returns `worker_unavailable` if there is no live worker heartbeat.

## 7. Model Provider

- `ModelProvider.decide(BoundedObservationContext)`: observations are passed as data wrapped in `<UNTRUSTED_GAME_OBSERVATION>`; the model returns only a JSON plan.
- `openai-compat`: local/private endpoints are allowed by default; public endpoints require `allowExternalModel: true`. Supports timeouts, 429 `Retry-After`, 5xx exponential backoff, and token usage tracking; if pricing is unknown, `costUsd: null`.
- If output fails Zod validation, the plan is empty and the policy falls back to a safe `wait`. Action kinds like `navigate`/`evaluate` do not exist in the schema.
- Low confidence (<0.25) is treated as unreliable and falls back to `wait`.
- Stuck detector: masked perceptual hash + action signature; after 3 similar steps tries an alternate input (Enter) → (if allowed) reload → `blocked`/`inconclusive` (`stuck_limit`). Never labeled as a game bug.
