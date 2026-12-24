import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ChromiumDriver } from "../../src/drivers/chromium/chromium-driver.js";
import { PlaytestService } from "../../src/runner/service.js";
import { startWorker } from "../../src/runner/worker.js";
import { registerSample, removeDir, tempDir, waitForTerminal } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) removeDir(dir); });

it("preserves calendar rollover and restores the recorded time at a session reload", async () => {
  const dir = tempDir("gqa-replay-calendar-");
  dirs.push(dir);
  const site = path.join(dir, "site");
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, "index.html"), `<!doctype html><html><body>
    <button style="position:fixed;inset:0;width:100%;height:100%">Record day</button>
    <script>document.querySelector('button').onclick = () => {
      const days = JSON.parse(localStorage.getItem('days') || '[]');
      days.push(new Date().getDate()); localStorage.setItem('days', JSON.stringify(days));
    };</script></body></html>`);
  const route = {
    version: 1,
    sessionBoundaries: [2],
    sessionClocks: [
      { stepIndex: 0, timeMs: new Date(2026, 11, 23, 23, 59).getTime() },
      { stepIndex: 2, timeMs: new Date(2026, 11, 25, 0, 5).getTime() },
    ],
    steps: [
      { action: { kind: "wait", durationMs: 100 }, timing: { startMs: 120000, endMs: 120200 } },
      { action: { kind: "tap", at: { x: 0.5, y: 0.5 } }, timing: { startMs: 120300, endMs: 121000 } },
      { action: { kind: "tap", at: { x: 0.5, y: 0.5 } }, timing: { startMs: 0, endMs: 700 } },
    ],
  };
  const routePath = path.join(dir, "route.json");
  fs.writeFileSync(routePath, JSON.stringify(route));
  const manifest = path.join(dir, "manifest.json");
  fs.writeFileSync(manifest, JSON.stringify({
    version: 1, projectId: "calendar", name: "Calendar",
    presets: [{ id: "test", maxWallMs: 60000, maxActions: 5, maxModelCalls: 0, maxArtifactBytes: 10000000, maxIdleMs: 30000 }],
    targets: [{ id: "site", type: "static-dir", dir: site, entry: "index.html" }],
    scenarios: [{ id: "replay", targetId: "site", mode: "replay", profile: "desktop", preset: "test", route: routePath }],
  }));
  const service = new PlaytestService({ dataDir: dir });
  const worker = startWorker({ dataDir: dir, pollMs: 40 });
  // Make the consumer/terminal race deterministic without delaying the storage
  // checkpoint itself: hold browser cleanup until after the terminal run is read.
  const cleanup = Promise.withResolvers<void>();
  const originalClose = ChromiumDriver.prototype.close;
  const close = vi.spyOn(ChromiumDriver.prototype, "close").mockImplementation(async function (this: ChromiumDriver) {
    await cleanup.promise;
    return originalClose.call(this);
  });
  const originalPause = ChromiumDriver.prototype.pauseReplayClock;
  const pause = vi.spyOn(ChromiumDriver.prototype, "pauseReplayClock").mockImplementationOnce(async function (this: ChromiumDriver) {
    const originalRead = this.currentReplayClockMs.bind(this);
    const read = vi.spyOn(this, "currentReplayClockMs").mockImplementationOnce(async () => (await originalRead()) - 1000);
    try {
      await originalPause.call(this);
    } finally {
      read.mockRestore();
    }
  });
  try {
    service.registerProject(manifest);
    const run = service.startRun({ projectId: "calendar", scenarioId: "replay" }).run;
    const result = await waitForTerminal(service, run.runId, 45000);
    expect(result.stopReason, result.errorMessage ?? undefined).toBe("goal_completed");
    expect(result.actionsCount).toBe(3);
    expect(result.modelCallsCount).toBe(0);
    const storage = JSON.parse(fs.readFileSync(path.join(service.runDir(run.runId), "storage-state.json"), "utf8"));
    const days = storage.origins[0].localStorage.find((entry: { name: string }) => entry.name === "days");
    expect(JSON.parse(days.value)).toEqual([24, 25]);
  } finally {
    cleanup.resolve();
    await worker.stop();
    close.mockRestore();
    pause.mockRestore();
    service.close();
  }
}, 60000);

it("reports a failed final storage checkpoint without claiming a clean pass", async () => {
  const dir = tempDir("gqa-storage-checkpoint-");
  dirs.push(dir);
  const service = new PlaytestService({ dataDir: dir });
  const worker = startWorker({ dataDir: dir, pollMs: 40 });
  const checkpoint = vi.spyOn(ChromiumDriver.prototype, "finalizeStorage").mockRejectedValue(new Error("checkpoint unavailable"));
  try {
    registerSample(service);
    const run = service.startRun({ projectId: "fixtures", scenarioId: "dom-menu-smoke" }).run;
    const result = await waitForTerminal(service, run.runId, 45000);
    expect(result).toMatchObject({
      state: "completed", stopReason: "goal_completed", goalVerification: "verified_pass", verdict: "partial",
    });
    expect(service.listFindings(run.runId).findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ class: "environment_limited", title: "Final resume storage checkpoint unavailable" }),
    ]));
  } finally {
    await worker.stop();
    checkpoint.mockRestore();
    service.close();
  }
});
