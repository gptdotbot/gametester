import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ompJsonStream, runOmpJson } from "../../src/policies/providers/omp-rpc.js";
import { OmpDecisionProvider } from "../../src/policies/providers/omp-decision.js";
import { ProviderError, type BoundedObservationContext } from "../../src/policies/providers/provider.js";
import { removeDir, sleep, tempDir } from "../helpers.js";

const dirs: string[] = [];
const originalBin = process.env.GAMETESTER_OMP_BIN;
const originalArgs = process.env.GAMETESTER_OMP_ARGS;

function writeScript(name: string, source: string): string {
  const dir = tempDir("gqa-omp-");
  dirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, source, "utf-8");
  return file;
}

function useScript(file: string): void {
  process.env.GAMETESTER_OMP_BIN = process.execPath;
  process.env.GAMETESTER_OMP_ARGS = JSON.stringify([file]);
}

afterEach(() => {
  if (originalBin === undefined) delete process.env.GAMETESTER_OMP_BIN;
  else process.env.GAMETESTER_OMP_BIN = originalBin;
  if (originalArgs === undefined) delete process.env.GAMETESTER_OMP_ARGS;
  else process.env.GAMETESTER_OMP_ARGS = originalArgs;
  for (const dir of dirs.splice(0)) removeDir(dir);
});

function observationContext(): BoundedObservationContext {
  return {
    runId: "run_test",
    goal: "Reach the menu",
    stepIndex: 0,
    maxSteps: 5,
    allowReload: false,
    allowedActions: ["tap", "wait"],
    observation: {
      observationId: "obs_000001",
      seq: 0,
      url: "http://127.0.0.1:3000/",
      title: "Game",
      textSummary: "Menu",
      probe: null,
      viewportCss: { width: 1440, height: 900 },
    },
    memory: { currentScreen: "", knownControls: [], lastSteps: [], findings: [] },
    screenshotDataUrl: null,
  };
}

describe("OMP JSON analysis adapter", () => {
  it("parses split JSONL chunks and skips invalid frames", async () => {
    const script = writeScript("json.mjs", `
      process.stdout.write('{"type":"text_delta","del');
      setTimeout(() => {
        process.stdout.write('ta":"hello "}');
        process.stdout.write('\\nnot valid json\\n');
        process.stdout.write(JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "hello world" }] } }) + "\\n");
        process.exit(0);
      }, 30);
    `);
    useScript(script);
    const text = await runOmpJson({ prompt: "ignored", timeoutMs: 5000 });
    expect(text).toBe("hello world");
  });

  it("extracts assistant text from a result frame and counts invalid frames", () => {
    const stream = ompJsonStream();
    stream.write('{"type":"text_delta","delta":"{\\"a\\":');
    stream.write('1}"}\n{bad\n');
    stream.write('{"type":"result","content":"final"}\n');
    expect(stream.finish()).toBe("final");
    expect(stream.invalidFrames()).toBe(1);
  });

  it("times out and kills a hanging process", async () => {
    const script = writeScript("hang.mjs", `setInterval(() => {}, 1000);`);
    useScript(script);
    await expect(runOmpJson({ timeoutMs: 120 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("aborts and kills a hanging process when cancelled", async () => {
    const script = writeScript("hang2.mjs", `setInterval(() => {}, 1000);`);
    useScript(script);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 80);
    await expect(runOmpJson({ timeoutMs: 5000, signal: controller.signal })).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("OmpDecisionProvider", () => {
  it("keeps one RPC session, parses split frames and validates the decision", async () => {
    const script = writeScript("rpc.mjs", `
      import readline from "node:readline";
      const rl = readline.createInterface({ input: process.stdin });
      let count = 0;
      rl.on("line", (line) => {
        const req = JSON.parse(line);
        count++;
        if (count > 1) return;
        const decision = JSON.stringify({ plan: [{ action: { kind: "wait", durationMs: 120 }, description: "wait" }], done: false, confidence: 0.8 });
        process.stdout.write(JSON.stringify({ id: req.id, type: "text_delta", delta: decision.slice(0, 12) }));
        setTimeout(() => {
          process.stdout.write("\\n" + JSON.stringify({ id: req.id, type: "text_delta", delta: decision.slice(12) }) + "\\n");
          process.stdout.write(JSON.stringify({ id: req.id, type: "message_end", message: { role: "assistant", content: [{ type: "text", text: decision }] }, usage: { prompt_tokens: 10, completion_tokens: 5 } }) + "\\n");
        }, 15);
      });
    `);
    useScript(script);
    const provider = new OmpDecisionProvider({ timeoutMs: 5000 });
    try {
      const decision = await provider.decide(observationContext());
      expect(decision.plan[0]?.action).toEqual({ kind: "wait", durationMs: 120 });
      expect(decision.done).toBe(false);
      expect(decision.confidence).toBe(0.8);
      expect(decision.usage).toMatchObject({ modelCalls: 1, promptTokens: 10, completionTokens: 5, costUsd: null });
    } finally {
      provider.dispose();
    }
  });

  it("returns invalid_model_output instead of throwing on schema errors", async () => {
    const script = writeScript("rpc-invalid.mjs", `
      import readline from "node:readline";
      const rl = readline.createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        const req = JSON.parse(line);
        process.stdout.write(JSON.stringify({ id: req.id, content: "not json at all" }) + "\\n");
      });
    `);
    useScript(script);
    const provider = new OmpDecisionProvider({ timeoutMs: 5000 });
    try {
      const decision = await provider.decide(observationContext());
      expect(decision.plan).toEqual([]);
      expect(decision.done).toBe(false);
      expect(decision.note).toBe("invalid_model_output");
    } finally {
      provider.dispose();
    }
  });

  it("enforces the model budget gate before spawning or sending", async () => {
    const provider = new OmpDecisionProvider({ timeoutMs: 1000 });
    const input = {
      ...observationContext(),
      modelBudget: { consumeAttempt: () => ({ ok: false as const, reason: "budget_limit" as const, detail: "limit reached" }) },
    };
    await expect(provider.decide(input)).rejects.toMatchObject({ code: "budget_exhausted" });
    expect(provider).toBeInstanceOf(OmpDecisionProvider);
  });

  it("rejects after dispose and never falls back to another provider", async () => {
    const script = writeScript("rpc-dispose.mjs", `
      import readline from "node:readline";
      readline.createInterface({ input: process.stdin }).on("line", () => {});
    `);
    useScript(script);
    const provider = new OmpDecisionProvider({ timeoutMs: 5000 });
    provider.dispose();
    await expect(provider.decide(observationContext())).rejects.toBeInstanceOf(ProviderError);
    await sleep(10);
  });
});
