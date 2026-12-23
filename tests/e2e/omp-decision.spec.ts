import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { PlaytestService } from "../../src/runner/service.js";
import type { WorkerHandle } from "../../src/runner/worker.js";
import {
  FIXTURES_DIR,
  removeDir,
  startTestWorker,
  tempDir,
  waitForTerminal,
} from "../helpers.js";

const cleanups: Array<() => Promise<void> | void> = [];
const originalBin = process.env.GAMETESTER_OMP_BIN;
const originalArgs = process.env.GAMETESTER_OMP_ARGS;

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
  if (originalBin === undefined) delete process.env.GAMETESTER_OMP_BIN;
  else process.env.GAMETESTER_OMP_BIN = originalBin;
  if (originalArgs === undefined) delete process.env.GAMETESTER_OMP_ARGS;
  else process.env.GAMETESTER_OMP_ARGS = originalArgs;
});

describe("OMP decision pilot through the worker", () => {
  it("uses one persistent omp --mode rpc session per run and validates actions in the worker", async () => {
    const dir = tempDir("gqa-omp-e2e-");
    const logFile = path.join(dir, "rpc.log");
    const script = path.join(dir, "mock-omp-rpc.mjs");
    fs.writeFileSync(script, `
      import fs from "node:fs";
      import readline from "node:readline";
      const logFile = ${JSON.stringify(logFile)};
      readline.createInterface({ input: process.stdin }).on("line", (line) => {
        const req = JSON.parse(line);
        fs.appendFileSync(logFile, process.pid + "\\n");
        const count = fs.readFileSync(logFile, "utf8").trim().split("\\n").length;
        const decision = count === 1
          ? { plan: [{ action: { kind: "tap", at: { x: 0.5, y: 0.3653 } }, description: "tap menu" }], done: false, confidence: 0.9 }
          : { plan: [], done: true, confidence: 0.9 };
        process.stdout.write(JSON.stringify({ id: req.id, content: JSON.stringify(decision) }) + "\\n");
      });
    `, "utf-8");
    process.env.GAMETESTER_OMP_BIN = process.execPath;
    process.env.GAMETESTER_OMP_ARGS = JSON.stringify([script]);

    const service = new PlaytestService({ dataDir: dir });
    const manifest = {
      version: 1,
      projectId: "omp-decision",
      name: "OMP Decision Pilot",
      model: { provider: "omp", timeoutMs: 5000 },
      presets: [
        { id: "explore", maxWallMs: 30000, maxActions: 10, maxModelCalls: 3, maxArtifactBytes: 25000000, maxIdleMs: 15000 },
      ],
      targets: [{ id: "dom-menu", type: "static-dir", dir: path.join(FIXTURES_DIR, "dom-menu-game"), entry: "index.html" }],
      scenarios: [
        { id: "explore-omp", targetId: "dom-menu", mode: "explore", profile: "desktop", preset: "explore", goal: "Reach level 2" },
      ],
    };
    const manifestPath = path.join(dir, "manifest.yaml");
    fs.writeFileSync(manifestPath, YAML.stringify(manifest));
    service.registerProject(manifestPath);
    const worker: WorkerHandle = startTestWorker(dir);
    cleanups.push(async () => {
      await worker.stop();
      service.close();
      removeDir(dir);
    });

    const started = service.startRun({ projectId: "omp-decision", scenarioId: "explore-omp" });
    const run = await waitForTerminal(service, started.run.runId, 60000);
    expect(run.state).toBe("completed");
    expect(run.modelCallsCount).toBe(2);
    const metrics = JSON.parse(
      fs.readFileSync(path.join(dir, "runs", run.runId, "metrics.json"), "utf-8"),
    ) as { modelProvider: string | null; modelTokens: { costUsd: number | null } | null };
    expect(metrics.modelProvider).toBe("omp");
    expect(metrics.modelTokens).toBeNull();
    const pids = fs.readFileSync(logFile, "utf-8").trim().split(/\r?\n/);
    expect(pids).toHaveLength(2);
    expect(new Set(pids).size).toBe(1);
  }, 60000);
});
