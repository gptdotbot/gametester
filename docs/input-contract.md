# Input and Observation Contract

## 1. Actions (`src/contracts/action.ts`)

Coordinates are normalized as `Point = { x, y }` in `[0, 1]` relative to the viewport CSS box. All objects are `.strict()`; extra fields are rejected.

| Kind | Schema | Bounds |
|---|---|---|
| `tap` | `{ kind: "tap", at: Point }` | `x,y ∈ [0,1]` |
| `drag` | `{ kind: "drag", from: Point, to: Point, durationMs }` | `50 ≤ durationMs ≤ 3000` (int) |
| `press` | `{ kind: "press", key: WhitelistedKey, durationMs }` | `20 ≤ durationMs ≤ 2000` (int) |
| `wait` | `{ kind: "wait", durationMs }` | `50 ≤ durationMs ≤ 10000` (int) |
| `reload` | `{ kind: "reload" }` | Only when `scenario.allowReload: true` |

Allowed keys: `ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Enter, Space, Escape, Tab, KeyW, KeyA, KeyS, KeyD, KeyP, KeyR, Digit1, Digit2, Digit3`.

`ActionSpec` (without `observationId`) is the model/policy output. Before each action, the runner attaches the latest observation ID to construct an `Action`. If `observationId` does not match the latest observation, the driver throws `StaleObservationError` and the action is not executed.

There are **no** action kinds for arbitrary navigation, `evaluate`, shell execution, CDP passthrough, or file access.

## 2. Coordinate Conversion (`src/drivers/chromium/coordinates.ts`)

- `normalizeToCss(point, box)` → CSS px. Default `box` is the viewport `{0, 0, width, height}`.
- Iframe support: the iframe's `getBoundingClientRect()` box is passed as `box`; normalized points are offset into the iframe content.
- `cssToDevicePixels(css, dpr)` → physical pixels (for screenshot/canvas comparisons).
- DPR is never mixed with CSS px; Playwright inputs use CSS px.

## 3. Postconditions (`src/contracts/observation.ts`)

| Type | Fields | Behavior |
|---|---|---|
| `textVisible` | `text` | `document.body.innerText` contains `text` (poll ~1200 ms) |
| `selectorVisible` | `selector` | Visible + bounding box inside viewport |
| `selectorAbsent` | `selector` | Absent or not visible |
| `noHorizontalOverflow` | `selector` | `scrollWidth ≤ clientWidth+1` and rect inside viewport. Because `innerWidth` can expand to overflowing layout under mobile emulation, `min(innerWidth, documentElement.clientWidth, visualViewport.width)` is used. |
| `probe` | `path`, `op: eq\|gte\|lte\|truthy`, `value?` | Dot path inside `window.__GAME_QA_PROBE__`; poll ~1200 ms |
| `pixelChanged` | `minRatio` (0..1) | Ratio of differing pixels in 32×32 grayscale before/after samples |
| `storageEquals` | `key`, `value` | `localStorage.getItem(key) === value` |
| `noConsoleErrors` | — | Console error count since run start is 0 |

A postcondition failure creates an `observed_once` finding. Classification at run end:

- if the same postcondition later succeeds, it stays `observed_once` / `medium` (transient);
- if it fails repeatedly (`failureCount >= 2`), it becomes `confirmed` / `high`;
- a single deterministic layout failure (`noHorizontalOverflow`, `selectorVisible`) is `confirmed` / `high` (direct layout measurement);
- any other single failure remains `observed_once` / `medium` and is never promoted to `confirmed` from one observation alone.

A critical full PNG is captured on failure. A scenario may also declare `terminalPostcondition`, an independent goal verifier evaluated after the policy reports done; a run is never `passed` on model self-report or zero actions alone.

## 4. Route JSON (`version: 1`)

```json
{
  "version": 1,
  "steps": [
    {
      "description": "Start button opens level 1",
      "action": { "kind": "tap", "at": { "x": 0.5, "y": 0.3653 } },
      "postcondition": { "type": "textVisible", "text": "Level 1" },
      "screenshot": true
    }
  ]
}
```

A `smoke` or `replay` scenario uses a `route` file or inline `steps`. If `smoke` has no steps, it waits 400 ms and finishes. `replay` executes steps in order and finishes with `goal_completed` once all steps complete.

## 5. Observation and Probe

On every run, the `window.__GAME_QA_PROBE__` getter (read-only snapshot) is read. The probe is untrusted page data; policies and models treat it strictly as data.

`scenario.observationMode` controls what a model provider may see:

| Mode | Probe to model | Intended use |
|---|---|---|
| `visual-only` (default) | **never** (`probe` omitted) | real games; screenshot + DOM text only |
| `assisted-readonly` | sanitized read-only probe | opt-in assisted QA |
| `fixture` | full fixture probe (hints, self-reports) | deterministic CI fixtures |

- `ready: true` → readiness.
- `hint` → suggested next `ActionSpec` for the fixture-only `FakeProvider` (CI/fixture provider; never a real model).
- `screen` and game-specific fields → postconditions and explore.
- `visualIssues: [{ title, description, severity? }]` → reported as `UX_review` fixture self-report findings, labeled separately from model-proposed findings.
- Model `proposedFindings` (severity, confidence, title, expected, observed, observationId/evidenceIds) are bounded, schema-validated, and labeled as model-proposed; they pass through `validator.ts` before being stored.

Observation object: `observationId`, `seq`, `viewportCss`, `imagePixels`, `screenshotRelPath` (canonical archived thumbnail even for deduped frames), `fullPngRelPath?`, `url` (redacted), `title`, `textSummary` (untrusted, 2000 chars, stripped of tags), `interactiveCount`, `visualHash`, `visualHashMasked`, `probe`, `duplicateOfPrevious?`, `canonicalScreenshotRelPath?`. The current frame is also kept ephemerally in driver memory so a model receives the latest image even when the archive dedups a similar frame; if no image is available, the run records an explicit `environment_limited` limitation and cannot pass visual QA.

## 6. Profiles and Mobile Emulation

| Profile | Viewport (CSS) | DPR | isMobile | hasTouch | locale | audioMuted |
|---|---|---|---|---|---|---|
| `desktop` | 1440×900 | 1 | false | false | `en-US` | `true` |
| `mobile-portrait` | 390×844 | 3 | true | true | `en-US` | `true` |
| `mobile-narrow` | 360×640 | 2 | true | true | `en-US` | `true` |

Profiles may set `locale` (default `en-US`) and `audioMuted` (default `true`); `audioMuted: false` launches Chromium without `--mute-audio` for explicit audio fidelity runs. Mobile profiles use **Chromium mobile emulation**. They are not presented as evidence for physical Android/iOS devices, Safari, or real-device GPU/audio; both the report and `manifest.json` state this explicitly.

## 7. Mobile Touch Sequence

- Tap: `page.touchscreen.tap(x, y)`.
- Drag: CDP `Input.dispatchTouchEvent` with `touchStart` → interpolated `touchMove` steps → `touchEnd`. On cancel/error, `touchCancel` is dispatched (`releaseInputs`).
- The `canvas-drag-puzzle` fixture records `touchstart/touchmove/touchend/touchcancel` events via `window.__GAME_QA_TOUCH_LOG__` and `probe.touchLog` (last 10) / `probe.touchCancelCount`.

## 8. Presets and Budgets

`maxWallMs`, `maxActions`, `maxModelCalls`, `maxArtifactBytes`, `maxIdleMs`, `perfSampling`, `perfSampleIntervalMs`.

- `maxModelCalls: 0` does not mean a zero-call cap on non-explore presets (treated as unlimited); manifest validation requires `≥ 1` for `explore` scenarios.
- The built-in `local-qa` preset is the default for new UI-generated exploratory scenarios: one hour, 1,000 model decisions, 3,000 real attempts, 7,200 actions, 500 MB evidence and 120-second idle limit. Select it explicitly for existing projects rather than silently overriding their configured caps. No cost cap is implied, and provider consent, credential, egress and optional hard cost constraints still apply.
- `local-qa-learning` uses the same limits but opts in to browser-clock pause during decisions, available only for local explore scenarios. It records host pause duration and adjusted action timing without changing real wall budgets. Learning is not release QA: an independently verified goal can still be reported, but a successful learning run remains partial and is excluded from coverage records. Server and out-of-page clocks are not controlled.
- Model screenshots are native CSS-pixel JPEGs (quality 85; lazy quality 92 on recovery), with a portable encoder fallback. Archived WebP previews and critical lossless PNG evidence are unchanged. Model guard failures are advisory P3 hypotheses with failed checks retained; independent scenario/replay assertions and telemetry still determine confirmed defects.
- Model budget accounting tracks decisions and real HTTP attempts separately. Every HTTP attempt (including 429/5xx retries) is checked against the global budget before the request; `maxModelCalls=1` permits at most one HTTP request. Token usage is tracked separately.
- A hard wall-time deadline aborts navigation, retries and postcondition waits through an `AbortSignal`; cleanup and finalization run under a separate bounded grace period.
- `time_limit` alone is not `failed`. A count-budget stop also remains partial; when a final admitted exploration action leaves an independently verifiable explicit goal, the runner checks that goal without another model call. An unmet goal at a budget stop is not itself a confirmed game defect.
- When `maxArtifactBytes` is exceeded, `ScreenshotManager` drops new images (`metrics.screenshotsDropped`) without deleting existing evidence.
- The timeline JSONL has its own disk size cap (further events are dropped and counted) and is gzip-compressed with a streaming pipeline on finalize (never loaded whole into RAM).
- At `start_run`, the resolved manifest, target, scenario, route steps/hash, profile, preset, permissions and static-dir build digest are stored as an immutable snapshot in SQLite. Workers and crash recovery execute only from that snapshot; a changed registry affects only new runs, and a changed `static-dir` build hash blocks the run (`blocked` / `inconclusive` / `harness_error` with `build_changed`).
