import { describe, expect, it } from "vitest";
import { BudgetTracker } from "../../src/runner/budget.js";

function makeTracker(overrides: Partial<{ maxWallMs: number; maxActions: number; maxModelCalls: number; maxArtifactBytes: number; maxIdleMs: number }> = {}) {
  let now = 1000;
  const tracker = new BudgetTracker(
    {
      maxWallMs: 10000,
      maxActions: 3,
      maxModelCalls: 2,
      maxArtifactBytes: 1000,
      maxIdleMs: 2000,
      ...overrides,
    },
    { now: () => now },
  );
  return {
    tracker,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("BudgetTracker", () => {
  it("enforces maxActions", () => {
    const { tracker } = makeTracker();
    expect(tracker.check().ok).toBe(true);
    tracker.recordAction();
    tracker.recordAction();
    expect(tracker.check().ok).toBe(true);
    tracker.recordAction();
    const result = tracker.check();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("budget_limit");
  });

  it("treats maxModelCalls=0 as unlimited (non-explore presets)", () => {
    const { tracker } = makeTracker({ maxModelCalls: 0 });
    expect(tracker.check().ok).toBe(true);
    tracker.recordModelCall();
    expect(tracker.check().ok).toBe(true);
  });

  it("enforces maxModelCalls when positive", () => {
    const { tracker } = makeTracker();
    tracker.recordModelCall();
    expect(tracker.check().ok).toBe(true);
    tracker.recordModelCall();
    const result = tracker.check();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("budget_limit");
    expect(tracker.remainingModelCalls()).toBe(0);
  });

  it("allows the final admitted decision's actions but not another model request", () => {
    const { tracker } = makeTracker({ maxModelCalls: 1 });
    expect(tracker.tryConsumeModelAttempt()).toEqual({ ok: true });
    tracker.recordDecision();
    expect(tracker.check().ok).toBe(false);
    expect(tracker.check({ committedDecision: true }).ok).toBe(true);
    expect(tracker.tryConsumeModelAttempt().ok).toBe(false);
    tracker.recordAction();
    tracker.recordAction();
    tracker.recordAction();
    expect(tracker.check({ committedDecision: true }).ok).toBe(false);
  });

  it("keeps model attempt budget errors distinct when maxActions is exhausted", () => {
    const { tracker } = makeTracker({ maxActions: 1, maxModelCalls: 2 });
    tracker.recordAction();
    const result = tracker.tryConsumeModelAttempt();
    expect(result).toEqual({ ok: true });
    tracker.recordAttempt();
    const exhausted = tracker.tryConsumeModelAttempt();
    expect(exhausted).toEqual({
      ok: false,
      reason: "budget_limit",
      detail: "model calls (decisions=0, attempts=2) >= maxModelCalls 2",
    });
  });

  it("reports time_limit when wall budget is exhausted", () => {
    const { tracker, advance } = makeTracker({ maxWallMs: 500 });
    advance(600);
    const result = tracker.check();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("time_limit");
    expect(tracker.elapsedWallMs()).toBe(600);
  });

  it("reports budget_limit on idle timeout", () => {
    const { tracker, advance } = makeTracker({ maxIdleMs: 500, maxWallMs: 100000 });
    advance(300);
    tracker.touch();
    advance(300);
    expect(tracker.check().ok).toBe(true);
    advance(300);
    const result = tracker.check();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("budget_limit");
  });

  it("enforces artifact byte quota", () => {
    const { tracker } = makeTracker({ maxArtifactBytes: 500 });
    tracker.recordArtifactBytes(400);
    expect(tracker.check().ok).toBe(true);
    tracker.recordArtifactBytes(100);
    const result = tracker.check();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.detail).toContain("artifact bytes");
  });

  it("tracks a monotonic snapshot", () => {
    const { tracker, advance } = makeTracker();
    tracker.recordAction();
    tracker.recordModelCall();
    tracker.recordArtifactBytes(120);
    advance(250);
    const snap = tracker.snapshot();
    expect(snap.actionsCount).toBe(1);
    expect(snap.modelCallsCount).toBe(1);
    expect(snap.artifactBytes).toBe(120);
    expect(snap.elapsedWallMs).toBe(250);
    expect(tracker.remainingActions()).toBe(2);
  });
});
