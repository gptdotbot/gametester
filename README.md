# AI Game Playtest

AI Game Playtest is a local gameplay quality assurance runner for browser games. It drives Chromium with mouse, keyboard, and emulated touch input, then produces structured findings and replayable evidence. It provides a command line interface, a local web interface, and a Model Context Protocol (MCP) server over standard input and output.

## Features

- Smoke, replay, and bounded exploratory play policies.
- Validated project manifests, scenarios, profiles, and execution budgets.
- Durable runs backed by SQLite, with worker recovery and idempotent requests.
- Timeline, screenshots, findings, reports, and checksummed ZIP exports.
- Chromium desktop and mobile emulation profiles.
- Optional OpenAI-compatible model provider; deterministic offline provider is the default.
- Local-only web UI and a typed stdio MCP interface.

## Architecture

```mermaid
flowchart LR
  CLI[CLI] --> Service[Playtest Service]
  UI[Local Web UI] --> Service
  MCP[stdio MCP] --> Service
  Service --> Store[SQLite Run Store]
  Service --> Worker[Worker Process]
  Worker --> Driver[Chromium Browser Driver]
  Worker --> Policy[Smoke / Replay / Explore]
  Worker --> Evidence[Timeline and Artifacts]
  Evidence --> Reports[Reports and ZIP Export]
```

The CLI, web UI, and MCP server share the same service layer. The worker performs browser sessions independently and persists run state and evidence through the service's storage model.

## Requirements

- Node.js 24 or later (the project uses `node:sqlite`).
- Playwright Chromium: `npx playwright install chromium`.
- Linux, Windows, and macOS are supported by Node.js and Playwright; browser installation requirements vary by platform.

## Install and quickstart

```bash
npm ci
npx playwright install chromium
npm run build
```

Register the sample project, start a worker in one terminal, and run a scenario in another:

```bash
node dist/cli/index.js project validate ./fixtures/sample-manifest.yaml
node dist/cli/index.js project register ./fixtures/sample-manifest.yaml
node dist/cli/index.js worker start
node dist/cli/index.js run --project fixtures --scenario dom-menu-smoke --wait
```

Inspect or export a run with `status <run-id>`, `report <run-id>`, and `export <run-id> --output ./qa-result.zip`.

## CLI commands

The CLI entry point is `gameplay-qa` after installation, or `node dist/cli/index.js` from a checkout. Main commands are `project validate`, `project register`, `worker start`, `run`, `status`, `cancel`, `report`, `export`, `ui`, and `mcp`. Run `gameplay-qa --help` and `gameplay-qa <command> --help` for available options.

## Local web UI

Start the worker in one terminal, then run:

```bash
gameplay-qa --data-dir .gameplay-qa ui --port 4317
```

Open the printed `http://127.0.0.1:<port>` URL. The UI can start and cancel runs, display live status and timelines, inspect findings and registered evidence, and download report archives. Port `0` requests an ephemeral port. The server binds only to loopback and validates Host and Origin headers.

## MCP over stdio

Configure an MCP client to launch the built CLI:

```json
{
  "mcpServers": {
    "gameplay-qa": {
      "command": "node",
      "args": ["/path/to/repository/dist/cli/index.js", "--data-dir", ".gameplay-qa", "mcp", "--transport", "stdio"]
    }
  }
}
```

Use an absolute path to the CLI entry point in client configurations. The worker must be running separately to execute runs. Standard output is reserved for JSON-RPC; diagnostics are written to standard error.

## Security model

Targets must be declared in a validated manifest. Browser egress is constrained by an origin allowlist; every HTTP(S) redirect hop is validated before it is fetched, and private, loopback, and metadata addresses are blocked for remote HTTPS targets. Runs execute from an immutable snapshot captured at `start_run`. The local UI binds to `127.0.0.1`; artifact access is limited to registered artifacts with filesystem containment checks. Model and page content cannot issue arbitrary navigation, evaluate code, execute shell commands, or read arbitrary files. Secrets are redacted from supported output paths, and browser storage state is not packaged. See [SECURITY.md](SECURITY.md) and the [threat model](docs/security-threat-model.md).

## Documentation

- [Quickstart and command examples](docs/quickstart.md)
- [Architecture](docs/architecture.md)
- [Input contract](docs/input-contract.md)
- [Example report](docs/example-report.md)

## License

This project and its included fixtures are licensed under Apache-2.0. See [LICENSE](LICENSE).
