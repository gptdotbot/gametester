import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import YAML from "yaml";
import jpeg from "jpeg-js";
import { afterEach, describe, expect, it } from "vitest";
import { PlaytestService } from "../../src/runner/service.js";
import type { WorkerHandle } from "../../src/runner/worker.js";
import { removeDir, startTestWorker, tempDir, waitForTerminal } from "../helpers.js";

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

function writeSite(dir: string): string {
  const site = path.join(dir, "site");
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(
    path.join(site, "index.html"),
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#111;color:#fff">
      <button id="a" style="position:fixed;left:0;top:0;width:50vw;height:20vh">A</button>
      <button id="b" style="position:fixed;left:0;top:20vh;width:50vw;height:20vh">B</button>
      <div id="status" style="position:fixed;left:0;top:45vh;font-size:20px">Menu</div>
      <script>
        window.__GAME_QA_PROBE__ = { screen: "menu" };
        document.getElementById("a").addEventListener("click", function () {
          if (window.__GAME_QA_PROBE__.screen === "menu") {
            window.__GAME_QA_PROBE__ = { screen: "mid" };
            document.getElementById("status").textContent = "Mid";
            document.body.style.background = "#234";
          }
        });
        document.getElementById("b").addEventListener("click", function () {
          if (window.__GAME_QA_PROBE__.screen === "mid") {
            window.__GAME_QA_PROBE__ = { screen: "done" };
            document.getElementById("status").textContent = "Done";
            document.body.style.background = "#468";
          }
        });
      </script>
    </body></html>`,
    "utf-8",
  );
  return site;
}

const TAP_A = { kind: "tap", at: { x: 0.25, y: 0.1 } } as const;
const TAP_B = { kind: "tap", at: { x: 0.25, y: 0.3 } } as const;

interface MockState {
  requests: number;
  bodies: Array<Record<string, unknown>>;
  bodyBytes: number[];
}

async function startDecisionMock(
  responder: (count: number, body: Record<string, unknown>) => unknown,
): Promise<{ url: string; state: MockState; close: () => Promise<void> }> {
  const state: MockState = { requests: 0, bodies: [], bodyBytes: [] };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      state.requests++;
      const text = Buffer.concat(chunks).toString("utf-8");
      const body = JSON.parse(text) as Record<string, unknown>;
      state.bodies.push(body);
      state.bodyBytes.push(Buffer.byteLength(text, "utf-8"));
      const decision = await responder(state.requests, body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: typeof decision === "string" ? decision : JSON.stringify(decision) } }],
        usage: { prompt_tokens: 100, completion_tokens: 30 },
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("mock bind failed");
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface SetupOptions {
  preset?: Record<string, unknown>;
  scenario?: Record<string, unknown>;
  profileIds?: string[];
  projectAnalysis?: Record<string, unknown>;
}

function writeManifest(dir: string, site: string, mockUrl: string, options: SetupOptions = {}): string {
  const manifestPath = path.join(dir, "manifest.yaml");
  fs.writeFileSync(manifestPath, YAML.stringify({
    version: 1,
    projectId: "efficiency",
    name: "Efficiency",
    model: {
      provider: "openai-compat",
      baseUrl: mockUrl,
      model: "mock-vlm",
      allowExternalModel: false,
      timeoutMs: 5000,
      maxRetries: 2,
      maxRetryDelayMs: 100,
    },
    presets: [{
      id: "explore",
      maxWallMs: 20000,
      maxActions: 6,
      maxModelCalls: 5,
      maxArtifactBytes: 20_000_000,
      maxIdleMs: 10000,
      ...options.preset,
    }],
    targets: [{ id: "site", type: "static-dir", dir: site, entry: "index.html" }],
    scenarios: [{
      id: "explore-site",
      targetId: "site",
      mode: "explore",
      profile: "desktop",
      preset: "explore",
      goal: "Reach Done",
      observationMode: "visual-only",
      terminalPostcondition: { type: "probe", path: "screen", op: "eq", value: "done" },
      ...options.scenario,
    }],
  }), "utf-8");
  return manifestPath;
}

async function runScenario(
  dir: string,
  manifestPath: string,
  service: PlaytestService,
  scenarioId = "explore-site",
) {
  fs.writeFileSync(manifestPath, fs.readFileSync(manifestPath, "utf-8"));
  const worker: WorkerHandle = startTestWorker(dir);
  cleanups.push(() => worker.stop());
  const started = service.startRun({ projectId: "efficiency", scenarioId });
  return waitForTerminal(service, started.run.runId, 45000);
}

describe("guarded action batching, bounded context and cost caps", () => {
  it.each([false, true])("keeps timed gameplay real-time unless learning is explicitly enabled (%s)", async (learning) => {
    const dir = tempDir("gqa-learning-clock-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    fs.writeFileSync(path.join(site, "index.html"), `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>
      <button id="start" style="position:fixed;left:0;top:0;width:50vw;height:20vh">Start</button>
      <button id="finish" style="position:fixed;left:0;top:20vh;width:50vw;height:20vh">Finish</button>
      <p id="status" style="position:fixed;top:45vh">Ready</p>
      <script>
      const status = document.getElementById("status");
      let timer, deadline;
      document.getElementById("start").onclick = () => {
        deadline = Date.now() + 1400;
        status.textContent = "Playing";
        timer = setTimeout(() => { status.textContent = "Expired"; }, 1400);
      };
      document.getElementById("finish").onclick = () => {
        if (Date.now() < deadline && status.textContent === "Playing") {
          clearTimeout(timer); status.textContent = "Done";
        }
      };
      </script></body></html>`);
    const mock = await startDecisionMock(async count => {
      if (count === 1) return { plan: [{ action: TAP_A }] };
      if (count === 2) {
        await new Promise(resolve => setTimeout(resolve, 2200));
        return { plan: [{ action: TAP_B }] };
      }
      return { plan: [], done: true };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, {
      preset: { pauseGameClockDuringDecision: learning },
      scenario: { terminalPostcondition: { type: "textVisible", text: "Done" } },
    }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.goalVerification).toBe(learning ? "verified_pass" : "verified_fail");
    expect(run.verdict).toBe("partial");
    expect(run.elapsedWallMs).toBeGreaterThanOrEqual(2200);
    expect(mock.state.requests).toBe(3);
    const metrics = JSON.parse(fs.readFileSync(path.join(dir, "runs", run.runId, "metrics.json"), "utf8"));
    expect(metrics.clockMode).toBe(learning ? "learning-paused" : "real-time");
    if (learning) {
      expect(metrics.gameClockPausedMs).toBeGreaterThanOrEqual(2000);
      expect(service.store.listCoverageRecords("efficiency")).toEqual([]);
      const route = service.exportRunAsRoute(run.runId).route;
      const actions = service.getTimeline(run.runId).filter(e => e.type === "action.intent");
      expect(actions[1]!.gameClockPausedMs).toBeGreaterThanOrEqual(2000);
      expect(route.steps[1]!.timing!.startMs).toBeLessThan(actions[1]!.tMs - 1800);
      expect(fs.readFileSync(path.join(dir, "runs", run.runId, "report.md"), "utf8")).toContain("LEARNING ONLY");
    } else {
      expect(metrics.gameClockPausedMs).toBeUndefined();
      expect(service.store.listCoverageRecords("efficiency")).toHaveLength(1);
    }
  }, 60000);

  it("rejects learning clock for non-exploration or remote targets", () => {
    const dir = tempDir("gqa-learning-scope-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    const manifestPath = writeManifest(dir, site, "http://127.0.0.1:9/v1");
    const manifest = YAML.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.targets.push({ id: "remote", type: "https-url", url: "https://example.invalid/game", allowedOrigins: ["https://example.invalid"] });
    manifest.scenarios.push({ id: "remote-explore", targetId: "remote", mode: "explore", preset: "explore", profile: "desktop", goal: "Explore" });
    manifest.scenarios.push({ id: "smoke", targetId: "site", mode: "smoke", preset: "default", profile: "desktop" });
    fs.writeFileSync(manifestPath, YAML.stringify(manifest));
    service.registerProject(manifestPath);
    for (const scenarioId of ["remote-explore", "smoke"]) {
      expect(() => service.startRun({ projectId: "efficiency", scenarioId, presetId: "local-qa-learning" })).toThrow(/Learning clock requires local exploratory gameplay/);
    }
  });

  it("aborts learning inference at the unchanged real wall deadline", async () => {
    const dir = tempDir("gqa-learning-deadline-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock(async () => {
      await new Promise(resolve => setTimeout(resolve, 4000));
      return { plan: [{ action: TAP_A }] };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, {
      preset: { pauseGameClockDuringDecision: true, maxWallMs: 2400 },
    }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(mock.state.requests).toBe(1);
    expect(run.stopReason).toBe("time_limit");
    expect(run.actionsCount).toBe(0);
    expect(run.elapsedWallMs).toBeLessThan(4000);
    expect(run.goalVerification).toBe("not_verified");
  }, 60000);

  it("keeps repeated failed model pixel guards as P3 hypotheses while recording failed checks", async () => {
    const dir = tempDir("gqa-advisory-guard-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock(count => count <= 4
      ? { plan: [{ action: TAP_B, postcondition: { type: "pixelChanged", minRatio: 0.5 } }, { action: TAP_A }] }
      : { plan: [], done: true });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, {
      preset: { maxModelCalls: 8, maxActions: 10 },
      scenario: { terminalPostcondition: undefined },
    }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    const findings = service.listFindings(run.runId, { limit: 50 }).findings;
    expect(run.verdict).toBe("partial");
    // A recovery fallback wait is permitted; the rejected guarded plan's
    // speculative second tap must never be dispatched.
    const inputs = service.getTimeline(run.runId).filter(e => e.type === "action.intent");
    expect(inputs.some(e => JSON.stringify(e.input) === JSON.stringify(TAP_A))).toBe(false);
    expect(run.actionsCount).toBeGreaterThanOrEqual(4);
    expect(findings.some(f => f.class === "confirmed" || f.severity === "P1")).toBe(false);
    expect(findings).toContainEqual(expect.objectContaining({
      class: "hypothesis", severity: "P3", title: "Exploration guard not satisfied: Postcondition failed: pixelChanged",
    }));
    expect(service.getTimeline(run.runId).filter(e => e.type === "action.result" && e.postcondition?.ok === false)).toHaveLength(4);
    expect(service.store.listArtifacts(run.runId).some(a => a.kind === "issue_png")).toBe(true);
  }, 60000);

  it("continues local QA past 15 decisions and through repeated unchanged frames", async () => {
    const dir = tempDir("gqa-local-qa-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    // The first 20 legitimate clicks do not advance this fixture. The old
    // stuck ladder terminated well before the model could try the valid path.
    const mock = await startDecisionMock((count) => {
      if (count <= 20) return { plan: [{ action: TAP_B }], confidence: 0.9 };
      if (count === 21) return {
        plan: [
          { action: TAP_A, postcondition: { type: "textVisible", text: "Mid" } },
          { action: TAP_B },
        ],
        confidence: 0.9,
      };
      return { plan: [], done: true, confidence: 0.9 };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, {
      scenario: { preset: "local-qa", allowReload: false },
    }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.state).toBe("completed");
    expect(run.stopReason).toBe("goal_completed");
    expect(run.goalVerification).toBe("verified_pass");
    expect(run.modelCallsCount).toBe(22);
    expect(run.actionsCount).toBe(22);
    expect(mock.state.requests).toBe(22);
    expect(mock.state.bodies.some((body) => JSON.stringify(body.messages).includes("RECOVERY: Still stalled"))).toBe(true);
    expect(mock.state.bodies.every((body) => !JSON.stringify(body.messages).includes("data:image/png;base64,"))).toBe(true);
    for (const request of mock.state.bodies) {
      const messages = request.messages as Array<{ content: unknown }>;
      const parts = messages.at(-1)!.content as Array<{ image_url?: { url: string } }>;
      const screenshot = parts.find(p => p.image_url)!.image_url!.url;
      const decoded = jpeg.decode(Buffer.from(screenshot.split(",")[1]!, "base64"), { useTArray: true });
      expect([decoded.width, decoded.height]).toEqual([1440, 900]);
    }
    const findings = service.listFindings(run.runId, { limit: 50 }).findings;
    expect(findings).toContainEqual(expect.objectContaining({
      class: "hypothesis", title: "Stuck state detected during exploration",
    }));
  }, 60000);

  it.each([true, false])("plays the admitted final guarded plan without exceeding explicit request limits (goal reached=%s)", async (reachGoal) => {
    const dir = tempDir("gqa-final-decision-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock(() => ({
      plan: [
        { action: TAP_A, postcondition: { type: "textVisible", text: "Mid" } },
        ...(reachGoal ? [{ action: TAP_B, postcondition: { type: "textVisible", text: "Done" } }] : []),
      ],
      confidence: 0.9,
    }));
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, {
      preset: { maxModelCalls: 1, maxModelAttempts: 1 },
    }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.stopReason).toBe("budget_limit");
    expect(run.goalVerification).toBe(reachGoal ? "verified_pass" : "verified_fail");
    expect(run.verdict).toBe("partial");
    const actions = service.getTimeline(run.runId).filter(e => e.type === "action.result");
    expect(actions.map(e => e.postcondition?.ok)).toEqual(reachGoal ? [true, true] : [true]);
    expect(run.actionsCount).toBe(reachGoal ? 2 : 1);
    expect(service.listFindings(run.runId, { limit: 50 }).findings.some(f => f.class === "confirmed")).toBe(false);
    expect(run.modelCallsCount).toBe(1);
    expect(mock.state.requests).toBe(1);
  }, 60000);

  it("executes a guarded 2-action sequence with per-action verification and no extra retries", async () => {
    const dir = tempDir("gqa-eff-guard-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock((count) => {
      if (count === 1) {
        return {
          plan: [
            { action: TAP_A, description: "press A", postcondition: { type: "probe", path: "screen", op: "eq", value: "mid" } },
            { action: TAP_B, description: "press B" },
          ],
          done: false,
          confidence: 0.9,
        };
      }
      return { plan: [], done: true, confidence: 0.9 };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, { scenario: { observationMode: "assisted-readonly" } }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.state).toBe("completed");
    expect(run.verdict).toBe("passed");
    expect(run.goalVerification).toBe("verified_pass");
    expect(run.actionsCount).toBe(2);
    expect(run.modelCallsCount).toBe(2);
    expect(mock.state.requests).toBe(2);
  }, 60000);

  it("truncates unguarded multi-action plans to one action and does not speculate", async () => {
    const dir = tempDir("gqa-eff-unguarded-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock((count) => {
      if (count === 1) {
        return { plan: [{ action: TAP_A }, { action: TAP_B }], done: false, confidence: 0.9 };
      }
      return { plan: [], done: true, confidence: 0.9 };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.actionsCount).toBe(1);
    expect(run.goalVerification).toBe("verified_fail");
    expect(run.verdict).toBe("partial");
    expect(mock.state.requests).toBe(2);
  }, 60000);

  it("stops remaining guarded actions and replans when a guard diverges", async () => {
    const dir = tempDir("gqa-eff-diverge-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock((count) => {
      if (count === 1) {
        return {
          plan: [
            { action: TAP_A, postcondition: { type: "probe", path: "screen", op: "eq", value: "WRONG" } },
            { action: TAP_B },
          ],
          done: false,
          confidence: 0.9,
        };
      }
      return { plan: [], done: true, confidence: 0.9 };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, { scenario: { observationMode: "assisted-readonly" } }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.actionsCount).toBe(1);
    expect(run.goalVerification).toBe("verified_fail");
    const findings = service.listFindings(run.runId, { limit: 50 }).findings;
    expect(findings.some((f) => f.title.includes("probe.screen"))).toBe(true);
  }, 60000);

  it("sends a native-size JPEG frame, keeps black-box prompts free of probes/analysis and records input bytes", async () => {
    const dir = tempDir("gqa-eff-frame-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock((count) => {
      if (count === 1) return { plan: [{ action: TAP_A }], done: false, confidence: 0.9 };
      if (count === 2) return { plan: [{ action: TAP_B }], done: false, confidence: 0.9 };
      return { plan: [], done: true, confidence: 0.9 };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    // Hidden source-aware analysis exists on disk but must not leak into visual-only prompts.
    fs.mkdirSync(path.join(dir, "projects"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "projects", "efficiency.analysis.json"),
      JSON.stringify({ summary: "SECRET_SOURCE_SUMMARY", genre: "puzzle", controls: [], proposals: [] }),
      "utf-8",
    );
    service.registerProject(writeManifest(dir, site, mock.url));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(run.state).toBe("completed");
    expect(run.goalVerification).toBe("verified_pass");
    expect(run.verdict).toBe("passed");
    expect(mock.state.requests).toBe(3);

    const firstBody = mock.state.bodies[0]!;
    const messages = firstBody["messages"] as Array<{ role: string; content: unknown }>;
    const serialized = JSON.stringify(messages);
    expect(serialized).not.toContain("SECRET_SOURCE_SUMMARY");
    expect(serialized).not.toContain("__GAME_QA_PROBE__");
    const user = messages[messages.length - 1]!;
    const parts = user.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    const userText = parts.find((p) => p.type === "text")?.text ?? "";
    expect(userText).not.toContain("SECRET_SOURCE_SUMMARY");
    expect(userText).not.toContain('"probe"');
    expect(userText).not.toContain("__GAME_QA_PROBE__");
    const image = parts.find((p) => p.type === "image_url");
    expect(image?.image_url?.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(mock.state.bodyBytes[0]!).toBeGreaterThan(500);
    // History stays bounded: by the third decision we keep only recent turns.
    const thirdMessages = mock.state.bodies[2]!["messages"] as Array<{ content: unknown }>;
    expect(thirdMessages.length).toBeLessThanOrEqual(12);

    const events = service.getTimeline(run.runId);
    const modelEvents = events.filter((e) => e.type === "model.decision");
    expect(modelEvents.length).toBe(3);
    for (const ev of modelEvents) {
      if (ev.type === "model.decision") {
        expect(ev.inputBytes).toBeGreaterThan(500);
        expect(ev.attempts).toBe(1);
        expect(ev.durationMs).toBeGreaterThanOrEqual(0);
      }
    }
    const captured = events.filter((e) => e.type === "observation.captured");
    expect(captured.length).toBeGreaterThanOrEqual(3);
    for (const ev of captured) {
      if (ev.type === "observation.captured") {
        expect(typeof ev.captureMs).toBe("number");
        expect(typeof ev.encodeMs).toBe("number");
        expect(ev.frameBytes).toBeGreaterThan(0);
      }
    }
    const artifacts = service.store.listArtifacts(run.runId);
    expect(artifacts.some((a) => a.kind === "thumbnail")).toBe(true);
  }, 60000);

  it("maps desktop/mobile CSS viewport coordinates and model frames correctly on Chromium emulation", async () => {
    const dir = tempDir("gqa-eff-mobile-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock((count) => {
      if (count === 1) return { plan: [{ action: TAP_A }], done: false, confidence: 0.9 };
      if (count === 2) return { plan: [{ action: TAP_B }], done: false, confidence: 0.9 };
      return { plan: [], done: true, confidence: 0.9 };
    });
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    const manifest = writeManifest(dir, site, mock.url, {
      profileIds: ["mobile-portrait"],
      scenario: { profile: "mobile-portrait" },
    });
    service.registerProject(manifest);
    const worker: WorkerHandle = startTestWorker(dir);
    cleanups.push(() => worker.stop());
    const started = service.startRun({ projectId: "efficiency", scenarioId: "explore-site" });
    const run = await waitForTerminal(service, started.run.runId, 45000);
    expect(run.state).toBe("completed");
    expect(run.verdict).toBe("passed");
    expect(run.goalVerification).toBe("verified_pass");
    expect(run.profileId).toBe("mobile-portrait");
    const firstBody = mock.state.bodies[0]!;
    const messages = firstBody["messages"] as Array<{ role: string; content: unknown }>;
    const user = messages[messages.length - 1]!;
    const parts = user.content as Array<{ type: string; image_url?: { url: string } }>;
    const dataUrl = parts.find((p) => p.type === "image_url")?.image_url?.url ?? "";
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
    const decoded = jpeg.decode(Buffer.from(base64, "base64"), { useTArray: true, formatAsRGBA: true });
    // Mobile emulation viewport is 390x844 CSS px; DPR 3 is handled by Chromium, model frame stays CSS-scaled/readable.
    expect(decoded.width).toBe(390);
    expect(decoded.height).toBe(844);
    const observation = service.getTimeline(run.runId).find((e) => e.type === "observation.captured");
    expect(observation && observation.type === "observation.captured" ? observation.viewportCss : null).toEqual({ width: 390, height: 844 });
  }, 60000);

  it("fails closed with zero HTTP requests when a cost cap cannot be evaluated from unknown pricing", async () => {
    const dir = tempDir("gqa-eff-cost-unknown-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock(() => ({ plan: [], done: true }));
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(writeManifest(dir, site, mock.url, { preset: { maxCostUsd: 0.01 } }));
    const run = await runScenario(dir, path.join(dir, "manifest.yaml"), service);
    expect(mock.state.requests).toBe(0);
    expect(run.state).toBe("completed");
    expect(run.verdict).toBe("partial");
    expect(run.stopReason).toBe("cost_limit");
  }, 60000);

  it("enforces a known-price cost cap before the first request and reports cost_limit", async () => {
    const dir = tempDir("gqa-eff-cost-known-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock(() => ({ plan: [], done: true }));
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    const manifest = writeManifest(dir, site, mock.url, { preset: { maxCostUsd: 0.01 } });
    // Add pricing by patching the manifest model via Agent Studio frozen at enqueue.
    fs.writeFileSync(path.join(dir, "agent-config.json"), JSON.stringify({
      language: "en",
      provider: "openai-compat",
      baseUrl: mock.url,
      model: "mock-vlm",
      inputPrice: 1000,
      outputPrice: 1000,
    }), "utf-8");
    // Explicit manifest endpoint/model uses Studio pricing snapshot; prices above make the estimate exceed the cap.
    service.registerProject(manifest);
    const run = await runScenario(dir, manifest, service);
    expect(mock.state.requests).toBe(0);
    expect(run.state).toBe("completed");
    expect(run.verdict).toBe("partial");
    expect(run.stopReason).toBe("cost_limit");
  }, 60000);

  it("rejects an explore preset with maxModelCalls=0 before any provider request", async () => {
    const dir = tempDir("gqa-eff-zero-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const mock = await startDecisionMock(() => ({ plan: [], done: true }));
    cleanups.push(() => mock.close());
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    expect(() => service.registerProject(writeManifest(dir, site, mock.url, { preset: { maxModelCalls: 0 } }))).toThrow(/maxModelCalls/);
    expect(mock.state.requests).toBe(0);
  });

  it("marks OMP hard cost cap as unsupported and never launches the OMP child", async () => {
    const dir = tempDir("gqa-eff-omp-cost-");
    cleanups.push(() => removeDir(dir));
    const site = writeSite(dir);
    const marker = path.join(dir, "omp-started.txt");
    const script = path.join(dir, "omp.mjs");
    fs.writeFileSync(script, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "started"); setInterval(()=>{},1000);`, "utf-8");
    process.env.GAMETESTER_OMP_BIN = process.execPath;
    process.env.GAMETESTER_OMP_ARGS = JSON.stringify([script]);
    const manifestPath = path.join(dir, "manifest.yaml");
    fs.writeFileSync(manifestPath, YAML.stringify({
      version: 1,
      projectId: "omp-cost",
      name: "OMP Cost",
      model: { provider: "omp", timeoutMs: 5000 },
      presets: [{ id: "explore", maxWallMs: 10000, maxActions: 3, maxModelCalls: 2, maxCostUsd: 0.5, maxArtifactBytes: 5_000_000, maxIdleMs: 5000 }],
      targets: [{ id: "site", type: "static-dir", dir: site, entry: "index.html" }],
      scenarios: [{ id: "explore-site", targetId: "site", mode: "explore", profile: "desktop", preset: "explore", goal: "Done" }],
    }), "utf-8");
    const service = new PlaytestService({ dataDir: dir });
    cleanups.push(() => service.close());
    service.registerProject(manifestPath);
    const worker = startTestWorker(dir);
    cleanups.push(() => worker.stop());
    const started = service.startRun({ projectId: "omp-cost", scenarioId: "explore-site" });
    const run = await waitForTerminal(service, started.run.runId, 30000);
    expect(run.state).toBe("failed");
    expect(run.stopReason).toBe("harness_error");
    expect(run.errorMessage).toContain("cost_cap_unsupported");
    expect(fs.existsSync(marker)).toBe(false);
  }, 60000);
});
