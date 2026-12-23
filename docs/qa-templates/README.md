# Gameplay QA — Playtest Templates & Player Personas Library

This folder contains reusable QA playtest templates designed to test browser games from different player perspectives and quality dimensions in **AI Game Playtest (Gameplay QA)**.

## Template Library

| File | Persona / Focus | Recommended Mode & Profile | Purpose |
|---|---|---|---|
| [00-autonomous-full-playtest.md](./00-autonomous-full-playtest.md) | Autonomous Full Playtest | `explore` · Desktop & Mobile | End-to-end continuous gameplay, progression, stability & bug hunting |
| [01-first-time-novice-player.md](./01-first-time-novice-player.md) | First-Time Novice (FTUE) | `explore` · Desktop & Mobile | Onboarding clarity, first 60s friction, visual affordances |
| [02-chaos-breaker-adversarial.md](./02-chaos-breaker-adversarial.md) | Chaos / Adversarial Breaker | `explore` · Desktop & Mobile | Input spam, state corruption, race conditions, crash hunting |
| [03-ui-ux-visual-layout-auditor.md](./03-ui-ux-visual-layout-auditor.md) | UI/UX & Visual Layout Auditor | `explore` · Desktop + Mobile | Clipping, overflow, contrast, HUD overlap, touch targets |
| [04-economy-progression-balance.md](./04-economy-progression-balance.md) | Economy & Progression Auditor | `explore` · Desktop | Counter accuracy, resource exploits, soft-lock detection |
| [05-core-loop-smoke-and-edge-cases.md](./05-core-loop-smoke-and-edge-cases.md) | Core Loop & Edge Cases | `explore` / `smoke` · Desktop | Win/lose conditions, level transitions, pause/resume, reset |
| [06-soak-stability-memory.md](./06-soak-stability-memory.md) | Soak & Long-Session Stability | `explore` · 30m / 3h | Long-run freezes, FPS/memory degradation, WebGL context loss |

## How to Use
- Select any template from **New Playtest -> QA Template** in the Web UI; its ready-to-use goal prompt automatically populates the **Goal / Scope** field.
- All findings must be backed by run evidence (screenshot + observation ID + reproduction steps); unsupported claims are downgraded to `hypothesis`.
