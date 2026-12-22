# Contributing

## Setup

```bash
npm ci
npx playwright install chromium
npm run build
npm run typecheck
npm test
```

Requirements: Node.js 24 LTS (`node:sqlite`), Playwright Chromium.

## Repository layout

- `src/contracts` — Zod schemas and shared types.
- `src/security` — egress, path safety, redaction, prompt-injection guard.
- `src/target` — target resolver and ephemeral static server.
- `src/drivers` — `BrowserDriver` and Chromium implementation (desktop + CDP touch).
- `src/policies` — smoke/replay/explore policies, stuck detector, model providers.
- `src/runner` — SQLite store, state machine, budget, executor, worker, service.
- `src/evidence` — timeline recorder, screenshots, packager.
- `src/report` — evidence validator, markdown report, JSON exporter.
- `src/cli`, `src/mcp` — thin interfaces over `PlaytestService`.
- `fixtures` — self-licensed test games, routes and sample manifest.
- `tests` — unit, contract, security, e2e.
- `scripts` — lint, license check, SBOM, soak.

## Rules

- Keep v0.1 boundaries: no Redis/Postgres/Docker/SaaS/web dashboard; no arbitrary navigation/evaluate/shell actions.
- Do not weaken tests or assertions to make a failing test pass; fix the root cause.
- New behavior needs tests; security-relevant changes need a test in `tests/security` or `tests/e2e`.
- Keep `src` free of `console.log`, `eval`, `new Function`, `child_process`, `file://` and TODO/FIXME markers (`npm run lint` enforces this).
- All external input (manifest, MCP arguments, model output, page content) must pass Zod validation or explicit guards.
- Do not include secrets, personal data, `storageState` or proprietary game files in fixtures or delivery artifacts.

## Checks before opening a PR

```bash
npm run lint
npm run typecheck
npm run build
npm test
npm run license-check
```

Optional:

```bash
npm run soak -- --duration-ms 10000 --scenario dom-menu-smoke
npm run sbom
```

CI runs the same checks on Node 24 plus a 2-minute deterministic soak. Paid model APIs and 3-hour soaks are not run in PR CI.
