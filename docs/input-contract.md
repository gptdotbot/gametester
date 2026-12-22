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

A postcondition failure creates an `observed_once` finding. If the same postcondition later succeeds (within the same run), it stays `observed_once` (transient); otherwise it escalates to `confirmed`. A critical full PNG is captured on failure.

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

- `ready: true` → readiness.
- `hint` → suggested next `ActionSpec` for the fake provider and tests.
- `screen` and game-specific fields → postconditions and explore.
- `visualIssues: [{ title, description, severity? }]` → reported as `UX_review` findings (not logic defects).

Observation object: `observationId`, `seq`, `viewportCss`, `imagePixels`, `screenshotRelPath`, `fullPngRelPath?`, `url` (redacted), `title`, `textSummary` (untrusted, 2000 chars, stripped of tags), `interactiveCount`, `visualHash`, `visualHashMasked`, `probe`.

## 6. Profiles and Mobile Emulation

| Profile | Viewport (CSS) | DPR | isMobile | hasTouch |
|---|---|---|---|---|
| `desktop` | 1440×900 | 1 | false | false |
| `mobile-portrait` | 390×844 | 3 | true | true |
| `mobile-narrow` | 360×640 | 2 | true | true |

Mobile profiles use **Chromium mobile emulation**. They are not presented as evidence for physical Android/iOS devices, Safari, or real-device GPU/audio; both the report and `manifest.json` state this explicitly.

## 7. Mobile Touch Sequence

- Tap: `page.touchscreen.tap(x, y)`.
- Drag: CDP `Input.dispatchTouchEvent` with `touchStart` → interpolated `touchMove` steps → `touchEnd`. On cancel/error, `touchCancel` is dispatched (`releaseInputs`).
- The `canvas-drag-puzzle` fixture records `touchstart/touchmove/touchend/touchcancel` events via `window.__GAME_QA_TOUCH_LOG__` and `probe.touchLog` (last 10) / `probe.touchCancelCount`.

## 8. Presets and Budgets

`maxWallMs`, `maxActions`, `maxModelCalls`, `maxArtifactBytes`, `maxIdleMs`, `perfSampling`, `perfSampleIntervalMs`.

- `maxModelCalls: 0` does not mean a zero-call cap on non-explore presets (treated as unlimited); manifest validation requires `≥ 1` for `explore` scenarios.
- `time_limit` alone is not `failed`.
- When `maxArtifactBytes` is exceeded, `ScreenshotManager` drops new images (`metrics.screenshotsDropped`) without deleting existing evidence.
