import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isTerminalState } from "../../src/contracts/run.js";
import { PlaytestService } from "../../src/runner/service.js";
import {
  SAMPLE_MANIFEST,
  removeDir,
  runCli,
  sleep,
  spawnCli,
  startTestWorker,
  tempDir,
  waitForCondition,
  waitForTerminal,
} from "../helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

function parseLastJson(stdout: string): Record<string, unknown> {
  const start = stdout.lastIndexOf("\n{");
  return JSON.parse(start >= 0 ? stdout.slice(start + 1) : stdout) as Record<string, unknown>;
}

describe("durable worker", () => {
  it("continues a queued run after the CLI process has exited", async () => {
    const dir = tempDir("gqa-worker-");
    dirs.push(dir);
    const reg = await runCli(["--data-dir", dir, "project", "register", SAMPLE_MANIFEST]);
    expect(reg.code).toBe(0);

    // CLI enqueues and exits; no worker is alive yet.
    const queued = await runCli([
      "--data-dir",
      dir,
      "run",
      "--project",
      "fixtures",
      "--scenario",
      "dom-menu-smoke",
    ]);
    expect(queued.code).toBe(0);
    const queuedJson = parseLastJson(queued.stdout);
    expect(queuedJson["state"]).toBe("queued");
    const runId = String(queuedJson["runId"]);

    const service = new PlaytestService({ dataDir: dir });
    try {
      expect(service.getRun(runId).state).toBe("queued");
      expect(service.store.hasLiveWorker()).toBe(false);

      // Worker starts in a separate lifecycle after CLI exited.
      const worker = startTestWorker(dir, { once: true });
      await worker.done;
      const run = service.getRun(runId);
      expect(run.state).toBe("completed");
      expect(run.verdict).toBe("passed");
      expect(run.stopReason).toBe("goal_completed");
    } finally {
      service.close();
    }
  }, 60000);

  it("recovers an in-flight run as interrupted/partial after worker SIGKILL", async () => {
    const dir = tempDir("gqa-sigkill-");
    dirs.push(dir);
    const service = new PlaytestService({ dataDir: dir });
    let workerChild: ReturnType<typeof spawnCli> | undefined;
    try {
      service.registerProject(SAMPLE_MANIFEST);
      workerChild = spawnCli([
        "--data-dir",
        dir,
        "worker",
        "start",
        "--poll-ms",
        "80",
        "--lease-ttl-ms",
        "1000",
      ]);
      await waitForCondition(
        () => service.store.hasLiveWorker(10000),
        15000,
        "worker registration",
      );

      const started = service.startRun({ projectId: "fixtures", scenarioId: "canvas-puzzle-long-drag" });
      const runId = started.run.runId;
      const timelineRaw = path.join(dir, "runs", runId, "timeline.jsonl");
      await waitForCondition(
        () => {
          const run = service.getRun(runId);
          if (isTerminalState(run.state)) throw new Error(`Run stopped before the in-flight checkpoint: ${run.stopReason}: ${run.errorMessage ?? ""}`);
          return run.state === "running" && fs.existsSync(timelineRaw) &&
            fs.readFileSync(timelineRaw, "utf-8").includes('"type":"action.intent"');
        },
        20000,
        "run in flight",
      );

      // Hard kill the worker process.
      workerChild.child.kill("SIGKILL");
      await workerChild.exited;
      expect(service.getRun(runId).state).toBe("running");

      // Wait for lease expiry, then start a fresh worker which must recover it.
      await sleep(1400);
      const recoveryWorker = startTestWorker(dir, { once: true, leaseTtlMs: 1000 });
      await recoveryWorker.done;

      const run = await waitForTerminal(service, runId, 15000);
      expect(run.state).toBe("interrupted");
      expect(run.verdict).toBe("partial");
      expect(run.stopReason).toBe("worker_lost");
      expect(run.errorMessage).toContain("worker_lost");
      const reportPath = path.join(dir, "runs", runId, "report.md");
      expect(fs.existsSync(reportPath)).toBe(true);
      expect(fs.readFileSync(reportPath, "utf-8")).toContain("worker_lost");
    } finally {
      if (workerChild && workerChild.child.exitCode === null && workerChild.child.signalCode === null) {
        workerChild.child.kill("SIGKILL");
        await workerChild.exited;
      }
      service.close();
    }
  }, 60000);
});
