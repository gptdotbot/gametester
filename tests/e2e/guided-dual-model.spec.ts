import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { PlaytestService } from "../../src/runner/service.js";
import { loadAgentConfig, saveAgentConfig } from "../../src/security/agent-config-store.js";
import { startUiServer } from "../../src/ui/server.js";
import { removeDir, startTestWorker, tempDir, waitForTerminal } from "../helpers.js";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

type Reply = Record<string, unknown> | string;
async function mock(name: string, decision: (turn: number) => Reply) {
  const seen: Array<{ body: Record<string, unknown>; auth?: string }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
      seen.push({ body, auth: req.headers.authorization });
      const reply = decision(seen.length);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: typeof reply === "string" ? reply : JSON.stringify(reply) } }],
        usage: { prompt_tokens: 100, completion_tokens: 25 },
      }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock model could not bind");
  return { name, seen, url: `http://127.0.0.1:${address.port}/v1` };
}

const GUIDE = "Puzzle. Click Play, then click the Next Level button to advance. Stop when Level Three appears.";
const GAME_HTML = `<!doctype html><html><head><title>Guide fixture</title></head>
<body style="margin:0;background:#222;color:#fff">
<button id="play" style="position:fixed;top:0;left:0;width:60vw;height:20vh">Play</button>
<button id="next" style="position:fixed;top:22vh;left:0;width:60vw;height:20vh" hidden>Next Level</button>
<span id="status" style="position:fixed;top:45vh">Menu</span>
<script>
  window.__GAME_QA_PROBE__ = { secret: "fixture-hidden-probe" };
  play.onclick = () => { play.hidden = true; next.hidden = false; statusLabel.textContent = "Level Complete"; document.body.style.background = "#445"; };
  next.onclick = () => { next.hidden = true; statusLabel.textContent = "Level Three"; document.body.style.background = "#466"; };
  const statusLabel = document.getElementById("status");
</script>
</body></html>`;
const advance = (y: number) => ({ plan: [{ action: { kind: "tap", at: { x: 0.3, y } } }], confidence: 0.9 });
const setup = (maxModelCalls = 60) => {
  const root = tempDir("guided-qa");
  cleanup.push(() => removeDir(root));
  const site = path.join(root, "site");
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, "index.html"), GAME_HTML);
  fs.writeFileSync(path.join(site, "credentials.js"), "const unrelated = 'fixture-credential-canary';");
  const manifest = path.join(root, "project.yaml");
  fs.writeFileSync(manifest, YAML.stringify({
    version: 1, projectId: "guided", name: "Guide fixture",
    targets: [{ id: "game", type: "static-dir", dir: site }],
    scenarios: [{ id: "explore", targetId: "game", mode: "explore", preset: "explore", goal: "Reach level three.",
      terminalPostcondition: { type: "textVisible", text: "Level Three" } }],
    presets: [{ id: "explore", maxWallMs: 30000, maxActions: 80, maxModelCalls,
      maxModelAttempts: maxModelCalls, maxArtifactBytes: 6000000, maxIdleMs: 10000 }],
  }));
  const dataDir = path.join(root, "data");
  const service = new PlaytestService({ dataDir });
  cleanup.push(() => service.close());
  service.registerProject(manifest);
  return { root, dataDir, service };
};

function studio(dataDir: string, primary: Awaited<ReturnType<typeof mock>>, helper: Awaited<ReturnType<typeof mock>>) {
  const configPath = path.join(dataDir, "agent-config.json");
  const cfg = {
    provider: "fake", language: "en",
    connections: [primary, helper].map(m => ({ id: m.name, baseUrl: m.url, apiKey: "local-fixture-" + m.name })),
    modelProfiles: [primary, helper].map(m => ({
      id: m.name, name: m.name, provider: "openai-compat", model: m.name, connectionId: m.name,
      thinkingLevel: m.name === primary.name ? "low" : "high", thinkingLevels: ["low", "high"],
    })),
    activeProfileId: primary.name, helperProfileId: helper.name,
  };
  saveAgentConfig(configPath, dataDir, cfg);
  return { cfg, configPath };
}

describe("project guidance and two-role exploration", () => {
  it("keeps drafts optional, generates only by request, and validates the UI run contract", async () => {
    const { dataDir, service } = setup();
    const primary = await mock("primary", () => advance(0.1));
    const helper = await mock("helper", () => ({ plan: [], done: false, memoryUpdate: { learnedMechanics: GUIDE } }));
    studio(dataDir, primary, helper);
    const ui = await startUiServer({ port: 0, service });
    cleanup.push(() => ui.close());
    const request = (route: string, method: string, body: unknown) => fetch(ui.url + route, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const runBody = { projectId: "guided", scenarioId: "explore", extraInstruction: "Check the exit animation." };
    expect((await fetch(ui.url + "/api/projects/guided").then(res => res.json())).gameGuide).toBeNull();
    expect((await request("/api/runs", "POST", runBody)).status).toBe(400);
    expect(helper.seen).toHaveLength(0);
    const draft = await request("/api/projects/guided/analyze?guide=1", "POST", {});
    expect(draft.status).toBe(200);
    expect(await draft.json()).toEqual({ gameGuide: GUIDE });
    expect(primary.seen).toHaveLength(0);
    expect(helper.seen).toHaveLength(1);
    expect(helper.seen[0]?.auth).toBe("Bearer local-fixture-helper");
    expect(helper.seen[0]?.body.reasoning_effort).toBe("high");
    const draftPrompt = JSON.stringify(helper.seen[0]?.body.messages);
    expect(draftPrompt).toContain("Next Level");
    expect(draftPrompt).not.toContain("fixture-credential-canary");
    expect(service.describeProject("guided").gameGuide).toBeNull();
    expect((await request("/api/projects/guided/game-guide", "PUT", { gameGuide: GUIDE })).status).toBe(200);
    expect((await request("/api/runs", "POST", { ...runBody, durationMinutes: 14 })).status).toBe(400);
    const started = await request("/api/runs", "POST", runBody);
    expect(started.status).toBe(201);
    const { run } = await started.json() as { run: { runId: string } };
    const snap = service.store.getRunSnapshot(run.runId);
    expect(snap).toMatchObject({ gameGuide: GUIDE, extraInstruction: runBody.extraInstruction, preset: { maxWallMs: 900_000 } });
    expect(snap?.modelConfig).toMatchObject({ model: "primary", thinkingLevel: "low" });
    expect(snap?.helperModelConfig).toMatchObject({ model: "helper", thinkingLevel: "high" });
    expect(JSON.stringify(snap)).not.toContain("local-fixture-");
    const configFile = path.join(dataDir, "agent-config.json");
    const config = loadAgentConfig(configFile, dataDir);
    const cleared = saveAgentConfig(configFile, dataDir, { ...config, apiKey: "", activeProfileId: null });
    expect(cleared).toMatchObject({ provider: "fake", model: "", activeProfileId: null, helperProfileId: "helper" });
    expect(cleared.connections).toHaveLength(2);

  });

  it("recovers a visible Next Level from invalid replies and low-confidence waits in Chromium", async () => {
    const { dataDir, service } = setup();
    const primary = await mock("primary", (turn) => {
      if (turn === 1) return advance(0.1);
      if (turn === 2) return "not valid JSON";
      if (turn === 3) return { plan: [], confidence: 0.1 };
      if (turn === 4) return advance(0.31);
      return { plan: [], done: true, confidence: 0.95 };
    });
    const helper = await mock("helper", () => ({
      plan: [{ action: { kind: "tap", at: { x: 0.95, y: 0.95 } } }],
      note: "The Next Level button is visible. Click it once.", confidence: 0.9,
    }));
    const { cfg, configPath } = studio(dataDir, primary, helper);
    service.saveGameGuide("guided", GUIDE);
    expect(() => saveAgentConfig(configPath, dataDir, { ...cfg, helperProfileId: "primary" })).toThrow(/different/);
    const { run } = service.startRun({ projectId: "guided", scenarioId: "explore", extraInstruction: "Watch transitions." });
    service.saveGameGuide("guided", "A replacement guide that must not reach the queued run.");
    saveAgentConfig(configPath, dataDir, {
      ...cfg, modelProfiles: cfg.modelProfiles.map(p => ({ ...p, thinkingLevel: "default" })), helperProfileId: null,
    });
    const worker = startTestWorker(dataDir);
    cleanup.push(() => worker.stop());
    const ended = await waitForTerminal(service, run.runId, 30000);
    expect(ended.goalVerification).toBe("verified_pass");
    expect(primary.seen).toHaveLength(5);
    expect(helper.seen).toHaveLength(1);
    expect(primary.seen[0]?.auth).toBe("Bearer local-fixture-primary");
    expect(helper.seen[0]?.auth).toBe("Bearer local-fixture-helper");
    expect(primary.seen[0]?.body.reasoning_effort).toBe("low");
    expect(helper.seen[0]?.body.reasoning_effort).toBe("high");
    expect(JSON.stringify(primary.seen[0]?.body.messages)).toContain(GUIDE);
    expect(JSON.stringify(primary.seen[0]?.body.messages)).toContain("Watch transitions.");
    expect(JSON.stringify(primary.seen[0]?.body.messages)).not.toContain("fixture-hidden-probe");
    expect(JSON.stringify(primary.seen[3]?.body.messages)).toContain("The Next Level button is visible.");
    const timeline = service.getTimeline(run.runId);
    const decisions = timeline.filter(e => e.type === "model.decision");
    expect(decisions.map(e => e.role)).toEqual(["primary", "primary", "primary", "helper", "primary", "primary"]);
    expect(decisions.map(e => e.outcome)).toEqual(["action", "invalid_output", "low_confidence", "advice", "action", "done"]);
    expect(timeline.filter(e => e.type === "action.intent")).toHaveLength(4);
    expect(decisions[3]?.escalationReason).toBe("low_confidence");
  }, 40000);
});
