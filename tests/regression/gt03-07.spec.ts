import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_PROFILES } from "../../src/contracts/manifest.js";
import { ChromiumDriver } from "../../src/drivers/chromium/chromium-driver.js";
import type { TelemetryEvent } from "../../src/drivers/chromium/telemetry.js";
import { readTimelineEvents } from "../../src/evidence/recorder.js";
import { PlaytestService } from "../../src/runner/service.js";
import type { WorkerHandle } from "../../src/runner/worker.js";
import { buildEgressPolicy } from "../../src/security/egress.js";
import type { ResolvedTarget } from "../../src/target/resolver.js";
import { removeDir, sleep, startTestWorker, tempDir, waitForTerminal } from "../helpers.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

interface BoundServer {
  url: string;
  close(): Promise<void>;
}

async function listen(handler: http.RequestListener): Promise<BoundServer> {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("test server has no TCP address");
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      const closed = Promise.withResolvers<void>();
      server.close(() => closed.resolve());
      await closed.promise;
    },
  };
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf-8");
}

function writeStaticGame(workDir: string, body: string): string {
  const gameDir = path.join(workDir, "game");
  writeFile(path.join(gameDir, "index.html"), body);
  return gameDir;
}

const DESKTOP_PROFILE = BUILTIN_PROFILES.find((p) => p.id === "desktop")!;

describe("GT-03 redirect-hop egress", () => {
  it("blocks a disallowed redirect hop before it reaches the canary and allows a same-origin redirect", async () => {
    let canaryHits = 0;
    const canary = await listen((_req, res) => {
      canaryHits++;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("canary");
    });

    const sameBody = "same-origin-redirect-ok";
    let target: BoundServer | null = null;
    target = await listen((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body><div id="app">redirect egress test</div><script>
          fetch('/same')
            .then((r) => r.text())
            .then((t) => {
              document.title = 'same:' + t;
              const el = document.createElement('div');
              el.textContent = t;
              document.body.appendChild(el);
            })
            .catch(() => { document.title = 'same:error'; });
          fetch('/redir').catch(() => {});
        </script></body></html>`);
        return;
      }
      if (pathname === "/same") {
        res.writeHead(302, { location: "/landed" });
        res.end();
        return;
      }
      if (pathname === "/landed") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end(sameBody);
        return;
      }
      if (pathname === "/redir") {
        res.writeHead(302, { location: `${canary.url}/exfiltrated` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });

    const runDir = tempDir("gqa-gt03-driver-");
    dirs.push(runDir);
    const targetUrl = `${target.url}/`;
    const egress = buildEgressPolicy(
      { id: "local-target", type: "local-url", url: targetUrl },
      targetUrl,
    );
    const resolvedTarget: ResolvedTarget = {
      targetId: "local-target",
      type: "local-url",
      url: targetUrl,
      origin: new URL(targetUrl).origin,
      egress,
      buildManifest: null,
      close: async () => {},
    };
    const driver = new ChromiumDriver({
      runId: "run_gt0307_redirect",
      profile: DESKTOP_PROFILE,
      target: resolvedTarget,
      runDir,
      quotaBytes: 25_000_000,
      perfSampling: false,
      perfSampleIntervalMs: 1000,
      headless: true,
      allowReload: false,
      readyTimeoutMs: 8000,
    });

    try {
      await driver.start();
      const events: TelemetryEvent[] = [];
      let sameOriginOk = false;
      let blocked: TelemetryEvent | undefined;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const obs = await driver.observe();
        events.push(...driver.drainTelemetry());
        if (obs.textSummary.includes(sameBody) || obs.title.includes(sameBody)) sameOriginOk = true;
        blocked = events.find(
          (e) => e.type === "network.blocked_by_policy" && e.reason.startsWith("redirect_"),
        );
        if (sameOriginOk && blocked) break;
        await sleep(100);
      }
      events.push(...driver.drainTelemetry());

      expect(sameOriginOk, "same-origin redirect response must reach the page").toBe(true);
      expect(blocked, "disallowed redirect hop must emit network.blocked_by_policy").toBeTruthy();
      if (blocked && blocked.type === "network.blocked_by_policy") {
        expect(blocked.reason).toContain("redirect_origin_not_allowed");
        expect(blocked.url.startsWith(canary.url)).toBe(true);
      }
      await sleep(200);
      expect(canaryHits).toBe(0);
    } finally {
      await driver.close().catch(() => {});
      await target.close().catch(() => {});
      await canary.close().catch(() => {});
    }
  }, 60_000);
});

describe("GT-07 immutable run snapshot", () => {
  it("executes the snapshot captured at start_run even after the registry changes", async () => {
    const dataDir = tempDir("gqa-gt07-snap-data-");
    const workDir = tempDir("gqa-gt07-snap-work-");
    dirs.push(dataDir, workDir);
    writeStaticGame(workDir, "<!doctype html><html><body><div>snapshot game</div></body></html>");
    const manifestPath = path.join(workDir, "manifest.yaml");
    writeFile(
      manifestPath,
      `version: 1
projectId: gt07snapshot
name: GT-07 Snapshot Fixture
targets:
  - id: game
    type: static-dir
    dir: ./game
    entry: index.html
scenarios:
  - id: replay-inline
    targetId: game
    mode: replay
    goal: original goal
    steps:
      - description: original step
        action:
          kind: wait
          durationMs: 150
`,
    );

    const service = new PlaytestService({ dataDir });
    let worker: WorkerHandle | null = null;
    try {
      service.registerProject(manifestPath);
      const started = service.startRun({ projectId: "gt07snapshot", scenarioId: "replay-inline" });
      const runId = started.run.runId;

      const registryPath = path.join(dataDir, "projects", "gt07snapshot.yaml");
      const registryText = fs.readFileSync(registryPath, "utf-8");
      expect(registryText).toContain("durationMs: 150");
      fs.writeFileSync(
        registryPath,
        registryText
          .replace("durationMs: 150", "durationMs: 5000")
          .replace(/goal: .*/m, "goal: mutated goal"),
        "utf-8",
      );

      worker = startTestWorker(dataDir, { once: true });
      await worker.done;
      const run = await waitForTerminal(service, runId, 20_000);
      expect(run.state).toBe("completed");

      const events = readTimelineEvents(path.join(dataDir, "runs", runId, "timeline.jsonl.gz"));
      const intent = events.find((e) => e.type === "action.intent");
      expect(intent).toBeTruthy();
      if (intent && intent.type === "action.intent") {
        expect(intent.input).toMatchObject({ kind: "wait", durationMs: 150 });
      }

      const row = service.store.db
        .prepare("SELECT snapshot_json FROM run_snapshots WHERE run_id = ?")
        .get(runId) as { snapshot_json?: string } | undefined;
      expect(row?.snapshot_json).toBeTruthy();
      const stored = service.store.getRunSnapshot(runId);
      expect(stored).toBeTruthy();
      expect(stored?.scenario.goal).toBe("original goal");
      expect(stored?.routeSteps?.[0]?.action).toMatchObject({ kind: "wait", durationMs: 150 });

      // Crash-recovery report regeneration must also use the stored snapshot,
      // not the mutated live registry.
      const reportPath = path.join(dataDir, "runs", runId, "report.md");
      fs.rmSync(reportPath, { force: true });
      const regenerated = service.ensureRunReport(runId);
      expect(regenerated).toContain("original goal");
      expect(regenerated).not.toContain("mutated goal");
    } finally {
      if (worker) await worker.stop().catch(() => {});
      service.close();
    }
  }, 60_000);

  it("blocks a run when the static-dir build digest changed after start_run", async () => {
    const dataDir = tempDir("gqa-gt07-build-data-");
    const workDir = tempDir("gqa-gt07-build-work-");
    dirs.push(dataDir, workDir);
    const gameDir = writeStaticGame(
      workDir,
      "<!doctype html><html><body><div>build v1</div></body></html>",
    );
    const manifestPath = path.join(workDir, "manifest.yaml");
    writeFile(
      manifestPath,
      `version: 1
projectId: gt07build
name: GT-07 Build Fixture
targets:
  - id: game
    type: static-dir
    dir: ./game
    entry: index.html
scenarios:
  - id: replay-inline
    targetId: game
    mode: replay
    steps:
      - action:
          kind: wait
          durationMs: 100
`,
    );

    const service = new PlaytestService({ dataDir });
    let worker: WorkerHandle | null = null;
    try {
      service.registerProject(manifestPath);
      const started = service.startRun({ projectId: "gt07build", scenarioId: "replay-inline" });
      const runId = started.run.runId;

      // Build changes after start_run but before the worker claims the run.
      fs.appendFileSync(path.join(gameDir, "index.html"), "<!-- changed -->");
      expect(service.store.getRunSnapshot(runId)?.buildDigest).toBeTruthy();

      worker = startTestWorker(dataDir, { once: true });
      await worker.done;
      const run = await waitForTerminal(service, runId, 20_000);
      expect(run.state).toBe("blocked");
      expect(run.verdict).toBe("inconclusive");
      expect(run.stopReason).toBe("harness_error");
      expect(run.errorMessage ?? "").toContain("build_changed");

      const reportPath = path.join(dataDir, "runs", runId, "report.md");
      expect(fs.existsSync(reportPath)).toBe(true);
      expect(fs.readFileSync(reportPath, "utf-8")).toContain("build_changed");
    } finally {
      if (worker) await worker.stop().catch(() => {});
      service.close();
    }
  }, 60_000);
});
