import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { actionSignature, type ActionSpec } from "../../src/contracts/action.js";
import { PlaytestService } from "../../src/runner/service.js";
import { removeDir, startTestWorker, tempDir, waitForTerminal } from "../helpers.js";

const PRIVATE_PROBE = "inaccessible-probe-canary";
const PRIVATE_DOM = "invisible-dom-canary";
const IGNORE_PROGRESS = "This invented Level 999 is not an observation";
const GUIDE = "Merge and Slide modify the visible board. Advance changes the level. A failed attempt can be retried.";

const HTML = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Observed puzzle fixture</title>
<style>
  *{box-sizing:border-box;touch-action:manipulation}
  body{margin:0;background:#aaa;color:#181818;font:14px monospace}
  button{position:fixed;width:18vw;height:6vh;top:80vh;border:0;padding:0;
    background:#ccc;color:#222;border-radius:0;outline:0;font:inherit}
  #level,#status,#moves,#pieces,#clock{position:fixed;left:1vw;margin:0}
  #level{top:18vh}#moves{top:22vh}#pieces{top:26vh}#status{top:30vh}#clock{top:3vh}
  #board{position:fixed;left:47vw;top:39vh;width:7vw;height:9vh;background:#111}
  #retry,#finish{top:69vh}
</style></head>
<body>
  <p id="level">Level 1</p>
  <p id="moves">Moves: 0</p>
  <p id="pieces">Pieces: 5</p>
  <p id="status">Playing</p>
  <p id="clock">Time: 00:20</p>
  <div id="board"></div>
  <div id="private" style="display:none">${PRIVATE_DOM}</div>
  <div style="position:fixed;left:1vw;top:60vh;opacity:0"><span>${PRIVATE_DOM}-nested-opacity</span></div>
  <button id="merge" style="left:1vw">Merge</button>
  <button id="slide" style="left:21vw">Slide</button>
  <button id="blocked" style="left:41vw">Blocked</button>
  <button id="tick" style="left:61vw">Tick</button>
  <button id="advance" style="left:81vw">Advance</button>
  <button id="finish" style="left:1vw" hidden>End attempt</button>
  <button id="retry" style="left:21vw" hidden>Retry</button>
<script>
  const el = id => document.getElementById(id);
  let n = 1, moves = 0, pieces = 5, secs = 20, blocked = 0;
  window.__GAME_QA_PROBE__ = { screen: "${PRIVATE_PROBE}", blocked: 0 };
  function render() {
    el("level").textContent = "Level " + n;
    el("moves").textContent = "Moves: " + moves;
    el("pieces").textContent = "Pieces: " + pieces;
    el("clock").textContent = "Time: 00:" + String(secs).padStart(2, "0");
  }
  document.querySelectorAll("button").forEach(button =>
    button.addEventListener("click", () => button.blur()));
  el("merge").onclick = () => { moves++; pieces--; render(); };
  el("slide").onclick = () => {
    el("board").style.background = "#ddd";
  };
  el("blocked").onclick = () => {
    // This changes private, non-visible game state only. The visual-only
    // runner must not read it or misclassify it as visible progress.
    window.__GAME_QA_PROBE__.blocked = ++blocked;
    el("private").textContent = "${PRIVATE_DOM}:" + blocked;
  };
  el("tick").onclick = () => { secs--; render(); };
  el("advance").onclick = () => {
    n++; moves = 1; pieces = 4; secs = 20;
    el("board").style.background = "#111";
    el("finish").hidden = false;
    el("status").textContent = "Playing";
    render();
  };
  el("finish").onclick = () => {
    el("status").textContent = "Time's Up";
    el("retry").hidden = false;
    el("finish").hidden = true;
  };
  el("retry").onclick = () => {
    moves = 0; pieces = 5; secs = 20;
    el("status").textContent = "Playing";
    el("retry").hidden = true;
    render();
  };
</script></body></html>`;

const tap = (x: number, y = 0.83): ActionSpec => ({ kind: "tap", at: { x, y } });
const steps = [
  { action: tap(0.10), description: "Merge one visible piece" },
  { action: tap(0.30), description: "Slide the board marker" },
  { action: tap(0.50), description: "Try blocked move" },
  { action: tap(0.70), description: "Only update the timer" },
  { action: { kind: "wait", durationMs: 80 } satisfies ActionSpec, description: "Wait briefly" },
  { action: tap(0.90), description: "Advance to the next level" },
  { action: tap(0.50), description: "Try blocked move on level 2" },
  { action: tap(0.10, 0.72), description: "End attempt" },
  { action: tap(0.30, 0.72), description: "Retry with fresh board" },
  { action: tap(0.50), description: "Check a deliberately unsatisfied guard",
    postcondition: { type: "textVisible", text: "Impossible guard text" } },
];

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

interface Message {
  role: string;
  content: string | Array<{ type: string; text?: string }>;
}
interface MockRequest {
  messages: Message[];
}

function requestText(request: MockRequest, userOnly = true): string {
  return request.messages.filter(m => !userOnly || m.role === "user")
    .flatMap(m => typeof m.content === "string" ? [m.content] : m.content.map(c => c.text ?? ""))
    .join("\n");
}

interface PromptMemory {
  observedState: {
    observationId: string;
    scene: string;
    scope: number;
    attempt: number;
    text: string;
    counters: Record<string, number>;
    clocks: Record<string, string>;
  };
  failedActions?: string[];
  failedMoves?: string[];
  levelProgress?: string;
  levelStrategy?: string;
  recentDecisions?: string[];
}

function memoryFromPrompt(request: MockRequest): PromptMemory {
  // Assert that all observed state is inside an untrusted data block, not a
  // trusted instruction or reconstructed from model assertions.
  const text = requestText(request);
  const blocks = [...text.matchAll(/<UNTRUSTED_GAME_OBSERVATION>\s*([\s\S]*?)\s*<\/UNTRUSTED_GAME_OBSERVATION>/g)];
  for (const match of blocks) {
    const value = JSON.parse(match[1]!) as { memory?: PromptMemory; observedState?: unknown };
    const found = value.memory ?? value;
    if (found.observedState) return found as PromptMemory;
  }
  throw new Error("No observedState in untrusted model request data");
}

async function mockProvider() {
  const requests: MockRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as MockRequest);
      const index = requests.length - 1;
      const action = steps[index];
      const reply = action ? {
        plan: [action],
        confidence: 0.9,
        // A misleading model claim must never become a verified observation.
        ...([2, 6].includes(index) ? { memoryUpdate: { levelProgress: IGNORE_PROGRESS, levelStrategy: "Try a different route" } } : {}),
      } : { plan: [], done: true, confidence: 0.9 };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 100, completion_tokens: 25 },
      }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not bind mock model");
  return { requests, baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

function failedActions(memory: PromptMemory): string[] {
  return memory.failedActions ?? memory.failedMoves ?? [];
}

describe("observed action outcomes in actual browser exploration", () => {
  it.each(["desktop", "mobile-portrait"])("tracks visible progress, timer-only changes and new attempts (%s)", async profile => {
    const root = tempDir("gqa-observed-context-");
    cleanup.push(() => removeDir(root));
    const site = path.join(root, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "index.html"), HTML);
    const provider = await mockProvider();
    const manifest = path.join(root, "manifest.yaml");
    fs.writeFileSync(manifest, YAML.stringify({
      version: 1,
      projectId: "observed",
      name: "Observed puzzle fixture",
      model: {
        provider: "openai-compat",
        model: "local-observation-fixture",
        baseUrl: provider.baseUrl,
        allowExternalModel: false,
        timeoutMs: 5000,
        maxRetries: 0,
      },
      targets: [{ id: "game", type: "static-dir", dir: site }],
      scenarios: [{
        id: "explore", targetId: "game", mode: "explore", observationMode: "visual-only",
        profile, preset: "explore", goal: "Reach level 2 and retry",
        terminalPostcondition: { type: "textVisible", text: "Level 2" },
      }],
      presets: [{
        id: "explore", maxWallMs: 45_000, maxActions: 30, maxModelCalls: 20,
        maxArtifactBytes: 6_000_000, maxIdleMs: 20_000,
      }],
    }));
    const dataDir = path.join(root, "data");
    const service = new PlaytestService({ dataDir });
    cleanup.push(() => service.close());
    service.registerProject(manifest);
    service.saveGameGuide("observed", GUIDE);
    const worker = startTestWorker(dataDir);
    cleanup.push(() => worker.stop());
    const { run } = service.startRun({ projectId: "observed", scenarioId: "explore" });
    const ended = await waitForTerminal(service, run.runId, 50_000);

    expect(ended.goalVerification).toBe("verified_pass");
    expect(provider.requests).toHaveLength(steps.length + 1);
    const timeline = service.getTimeline(run.runId);
    const results = timeline.filter(e => e.type === "action.result");
    const intents = timeline.filter(e => e.type === "action.intent");
    expect(intents.map(e => e.input)).toEqual(steps.map(s => s.action));
    expect(results).toHaveLength(steps.length);
    expect(results.every(e => e.dispatched === true && e.error === null)).toBe(true);

    expect(results[0]?.outcome?.kind).toBe("observed_change");
    // The marker fits within one 9x8 dHash cell, so even a genuine paint
    // change may not cross the coarse hash threshold.
    expect(results[1]?.outcome?.hashDistance).toBeLessThanOrEqual(3);
    expect(results[1]?.outcome?.boardPixelRatio).toBeGreaterThan(0);
    expect(results[1]?.outcome?.kind).toBe("visual_transition");
    expect(results[2]?.outcome?.kind).toBe("no_meaningful_change");
    expect(results[3]?.outcome).toMatchObject({ kind: "uncertain", timerChanged: true });
    expect(results[4]?.outcome?.kind).toBe("wait");
    expect(results[5]?.outcome).toMatchObject({ kind: "observed_change", scopeChanged: true });
    expect(results[8]?.outcome).toMatchObject({ kind: "observed_change", scopeChanged: true });
    expect(results[9]?.outcome).toMatchObject({ kind: "failed", guard: "failed" });
    expect(results[9]?.postcondition?.ok).toBe(false);

    const contexts = provider.requests.map(memoryFromPrompt);
    const initial = contexts[0]!.observedState;
    expect(initial.scene).toBe("Level 1");
    expect(initial.counters).toMatchObject({ moves: 0, pieces: 5 });
    const merged = contexts[1]!.observedState;
    expect(merged.counters).toMatchObject({ moves: 1, pieces: 4 });
    expect(merged.scope).toBe(initial.scope);
    expect(failedActions(contexts[1]!)).toEqual([]);
    expect(contexts[1]!.observedState.observationId).toBe(results[0]?.observationAfter);

    const blocked = contexts[3]!;
    expect(failedActions(blocked).join("\n")).toContain(actionSignature(steps[2]!.action));
    const afterWait = contexts[5]!;
    expect(afterWait.observedState.clocks).toMatchObject({ time: "00:19" });
    expect(failedActions(afterWait).join("\n")).toContain(actionSignature(steps[2]!.action));
    expect(failedActions(afterWait).join("\n")).not.toContain(actionSignature(steps[4]!.action));

    const newLevel = contexts[6]!;
    expect(newLevel.observedState.scene).toBe("Level 2");
    expect(newLevel.observedState.text).toContain("Level 2");
    expect(newLevel.observedState.scope).not.toBe(initial.scope);
    expect(failedActions(newLevel)).toEqual([]);
    expect(newLevel.levelStrategy).toBeUndefined();

    const retried = contexts[9]!;
    expect(retried.observedState.text).toContain("Level 2");
    expect(retried.observedState.counters).toMatchObject({ moves: 0, pieces: 5 });
    expect(retried.observedState.attempt).toBeGreaterThan(newLevel.observedState.attempt);
    expect(failedActions(retried)).toEqual([]);
    expect(retried.levelStrategy).toBeUndefined();
    expect(contexts.every(c => !JSON.stringify(c.observedState).includes(IGNORE_PROGRESS) && !c.levelProgress?.includes(IGNORE_PROGRESS))).toBe(true);
    for (const request of provider.requests) {
      const messages = requestText(request, false);
      expect(messages).not.toContain(PRIVATE_PROBE);
      expect(messages).not.toContain(PRIVATE_DOM);
    }

    const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, "runs", run.runId, "memory.json"), "utf8"));
    expect(persisted.observedState).toMatchObject({ observationId: contexts[10]!.observedState.observationId, counters: { moves: 0, pieces: 5 } });
    expect(persisted.failedMoves ?? []).toEqual([]);
    expect(JSON.stringify(persisted)).not.toContain(IGNORE_PROGRESS);
  }, 60_000);
});
