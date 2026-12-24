import { describe, expect, it } from "vitest";
import type { ActionSpec } from "../../src/contracts/action.js";
import type { Observation } from "../../src/contracts/observation.js";
import { classifyActionOutcome, indicatesBoardProgress, recordObservedAction, refreshObservedMemory } from "../../src/policies/observed-state.js";
import { emptyMemory } from "../../src/policies/policy.js";

const tap: ActionSpec = { kind: "tap", at: { x: 0.5, y: 0.5 } };
const obs = (id: string, textSummary: string, overrides: Partial<Observation> = {}): Observation => ({
  observationId: id, runId: "fixture", seq: Number(id), capturedAt: "2026-01-01T00:00:00.000Z",
  viewportCss: { width: 800, height: 600 }, imagePixels: { width: 800, height: 600 },
  screenshotRelPath: null, title: "Game", url: "http://127.0.0.1/game", textSummary,
  interactiveCount: 1, visualHash: "0000000000000000", probe: { secret: "fixture-hidden" },
  ...overrides,
});

describe("single action outcome", () => {
  const before = obs("1", "Level 6 Moves: 2 Pieces: 2 Time: 00:20");
  const check = { type: "pixelChanged" as const, minRatio: 0.001 };
  const compare = (after: Observation, opts: Partial<Parameters<typeof classifyActionOutcome>[0]> = {}) =>
    classifyActionOutcome({ action: tap, dispatched: true, before, after, result: null, pixelRatio: 0, boardPixelRatio: 0, ...opts });

  it("never equates a coarse hash match with rejected gameplay", () => {
    const after = obs("2", "Level 6 Moves: 3 Pieces: 1 Time: 00:19");
    expect(compare(after, { guard: check, result: { ok: true, detail: "fixture" }, pixelRatio: 0.005, boardPixelRatio: 0.004 }))
      .toMatchObject({ kind: "observed_change", guard: "passed", hashDistance: 0, timerChanged: true });
  });
  it("keeps transition, unchanged, timer, guard failure and unavailable evidence distinct", () => {
    expect(compare(obs("2", before.textSummary), { guard: check, result: { ok: true, detail: "fixture" }, pixelRatio: 0.002, boardPixelRatio: 0.003 }).kind).toBe("visual_transition");
    expect(compare(obs("2", before.textSummary)).kind).toBe("no_meaningful_change");
    expect(compare(obs("2", "Level 6 Moves: 2 Pieces: 2 Time: 00:19"), {
      guard: check, result: { ok: true, detail: "clock pixels" }, pixelRatio: 0.002
    }).kind).toBe("uncertain");
    expect(compare(obs("2", "Level 6 Moves: 3 Pieces: 1"), { result: { ok: false, detail: "guard" } })).toMatchObject({ kind: "failed", visibleChanged: true });
    expect(compare(obs("2", before.textSummary), { pixelRatio: null, boardPixelRatio: null }).kind).toBe("uncertain");
    expect(compare(obs("2", before.textSummary), { action: { kind: "wait", durationMs: 100 } }).kind).toBe("wait");
  });
  it("does not reset board stagnation for an unlabeled header-only pixel transition", () => {
    const header = compare(obs("2", before.textSummary), {
      guard: check, result: { ok: true, detail: "header pixels" }, pixelRatio: 0.01, boardPixelRatio: 0,
    });
    expect(header.kind).toBe("visual_transition");
    expect(indicatesBoardProgress(header)).toBe(false);
    const board = compare(obs("3", before.textSummary), {
      guard: check, result: { ok: true, detail: "board pixels" }, pixelRatio: 0.01, boardPixelRatio: 0.012,
    });
    expect(indicatesBoardProgress(board)).toBe(true);
  });
  it("updates observed counters and clears previous scope coordinates on new levels or retries", () => {
    const memory = emptyMemory("Play");
    refreshObservedMemory(memory, before);
    memory.levelStrategy = "OLD_COORDINATES";
    memory.progressHypothesis = { observationId: "1", text: "Old L3" };
    const next = obs("2", "Level 6 Moves: 3 Pieces: 1 Time: 00:19");
    refreshObservedMemory(memory, next);
    const change = classifyActionOutcome({ action: tap, dispatched: true, before, after: next, result: null, pixelRatio: 0.01, boardPixelRatio: 0.01 });
    recordObservedAction(memory, change, tap, "tap:0.5,0.5", "try", before, next);
    expect(memory.observedState?.counters).toMatchObject({ moves: 3, pieces: 1 });
    expect(memory.levelProgress).toContain("pieces: 1");
    expect(memory.levelProgress).not.toContain("Old L3");
    expect(memory.progressHypothesis).toBeUndefined();
    expect(memory.levelStrategy).toBeUndefined();
    expect(memory.failedMoves).toEqual([]);
    const timeout = obs("3", "Level 6 Time's Up Moves: 3 Pieces: 1 Time: 00:00");
    refreshObservedMemory(memory, timeout);
    const retry = obs("4", "Level 6 Moves: 0 Pieces: 2 Time: 00:20");
    refreshObservedMemory(memory, retry);
    expect(memory.observedState).toMatchObject({ observationId: "4", attempt: 2, counters: { moves: 0, pieces: 2 } });
    expect(memory.retryEvidence?.join(" ")).toContain("changed visible moves, pieces");
    expect(memory.lastSteps).toEqual([]);
    expect(JSON.stringify(memory)).not.toContain("fixture-hidden");
    const newLevel = obs("5", "Level 7 Moves: 0 Pieces: 8 Time: 00:30");
    refreshObservedMemory(memory, newLevel);
    expect(memory.observedState?.scene).toBe("Level 7");
    expect(memory.retryEvidence).toEqual([]);
  });
});
