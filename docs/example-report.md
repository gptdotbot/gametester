# AI Game Playtest Report — run_56e65f3f011caa9b

Generated at: 2026-12-22T21:33:34.177Z | Tool: gameplay-qa v0.1.0

## 1. Status / Build / Profile

- **Project / Scenario / Target:** fixtures / dom-menu-clip-bug / dom-menu-clip
- **Mode:** replay | **State:** completed | **Verdict:** failed | **StopReason:** goal_completed
- **Run ID:** `run_56e65f3f011caa9b` | **Batch:** `bat_622dd789d28ef0cc`
- **Profile:** mobile-narrow — 360×640 CSS px, DPR 2, isMobile=true, hasTouch=true
- **Emulation note:** Results are from **Chromium mobile emulation**; this is not evidence for a physical Android/iOS device, Safari, or real-device GPU/audio behavior.
- **Target:** static-dir — http://127.0.0.1:63462/index.html?bug=clip
- **Build:** SHA-256 `96082dc741946e77a0401394bad2fe063945434ff7ea29197bae0054811fdfc0`
- **Preset:** default (maxWallMs=60000, maxActions=50, maxModelCalls=0, maxArtifactBytes=25000000, maxIdleMs=15000)
- **Duration:** 1.16 s | **Actions:** 2 | **Model calls:** 0
- **Start / End:** 2026-12-22T21:33:32.965Z / 2026-12-22T21:33:34.171Z

## 2. Scope

- **Goal:** (not defined)
- **Policy:** replay
- **Reload allowed:** no
- **Observations:** 4 observations | **Postcondition checks:** 2 (failed: 1)
- **Evidence:** 3 saved screenshots (dropped: 0), total artifacts 117.1 KiB
- **Surface:** Declarative actions only (tap, drag, press, wait, reload if allowed); no arbitrary shell/CDP/evaluate/URL navigation.

## 3. P0–P3 Findings

Summary: P0=0 | P1=1 | P2=0 | P3=0

### [P1] [confirmed] UI overflow: #start-btn

- **ID:** `fnd_1df3ec4540fd6996`
- **Class:** confirmed | **Severity:** P1 | **Confidence:** high | **Category:** ux
- **Description:** scrollWidth=428 clientWidth=428 rect=[33,191,463,239] viewport=360x640. Action: {"kind":"wait","durationMs":100}.
- **Evidence:** `obs_000001`, `obs_000003`
- **Reproduction:** scenario=dom-menu-clip-bug; action={"kind":"wait","durationMs":100}; postcondition={"type":"noHorizontalOverflow","selector":"#start-btn"}
- **Verification note:** The same postcondition did not recover in subsequent steps; confirmed as a persistent defect.

## 4. Technical Measurements vs UX Separation

### Technical measurements

- Console events: 0 (error: 0)
- Page errors: 0
- Network non-2xx: 0 | failed requests: 0 | blocked by policy: 0
- Third-party requests blocked by policy are not counted as game defects.
- Perf sampling was disabled for this run.

### Technical findings

- None.

### UX / visual findings

- `fnd_1df3ec4540fd6996` [P1][confirmed] UI overflow: #start-btn

## 5. Open Items

No open items or unverified claims.

## 6. Limitations

- Mobile profiles use Chromium emulation; they do not validate physical devices, Safari, or real-device GPU/audio.
- The core runs without a vision model; in explore mode, a provider failure may mark the run `partial` while preserving browser evidence.
- The model/policy can only request allowed declarative actions; in-page text is treated as untrusted data.
- Every finding requires a valid evidence reference belonging to this run; unverified claims are downgraded to `hypothesis`.
- Budget limits: wall 60000 ms, actions 50, model calls 0, artifact 25000000 B, idle 15000 ms.
