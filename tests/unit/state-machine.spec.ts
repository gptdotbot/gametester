import { describe, expect, it } from "vitest";
import {
  InvalidTransitionError,
  assertTransition,
  canTransition,
  validateRunInvariant,
} from "../../src/runner/state-machine.js";

describe("run state machine", () => {
  it("allows only forward lifecycle transitions", () => {
    expect(canTransition("queued", "preparing")).toBe(true);
    expect(canTransition("preparing", "running")).toBe(true);
    expect(canTransition("running", "collecting")).toBe(true);
    expect(canTransition("collecting", "completed")).toBe(true);
    expect(canTransition("queued", "cancelled")).toBe(true);
    expect(canTransition("running", "blocked")).toBe(true);
    expect(canTransition("completed", "running")).toBe(false);
    expect(canTransition("cancelled", "completed")).toBe(false);
    expect(canTransition("queued", "completed")).toBe(false);
    expect(() => assertTransition("completed", "failed")).toThrow(InvalidTransitionError);
    expect(() => assertTransition("running", "running")).not.toThrow();
  });

  it("rejects verdicts on non-terminal states", () => {
    expect(validateRunInvariant({ state: "running", verdict: null, stopReason: null })).toBeNull();
    expect(validateRunInvariant({ state: "running", verdict: "passed", stopReason: null })).not.toBeNull();
    expect(validateRunInvariant({ state: "running", verdict: null, stopReason: "time_limit" })).not.toBeNull();
  });

  it("requires stopReason on terminal states", () => {
    expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason: null })).not.toBeNull();
    expect(validateRunInvariant({ state: "cancelled", verdict: "partial", stopReason: null })).not.toBeNull();
    expect(validateRunInvariant({ state: "cancelled", verdict: "partial", stopReason: "user_cancel" })).toBeNull();
    expect(validateRunInvariant({ state: "interrupted", verdict: "partial", stopReason: "worker_lost" })).toBeNull();
    expect(validateRunInvariant({ state: "blocked", verdict: "inconclusive", stopReason: "stuck_limit" })).toBeNull();
  });

  it("never allows passed on error/cancel/lost/stuck stop reasons", () => {
    for (const stopReason of [
      "harness_error",
      "unsafe_navigation",
      "target_unreachable",
      "worker_lost",
      "user_cancel",
      "stuck_limit",
    ] as const) {
      expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason })).not.toBeNull();
    }
    expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason: "time_limit" })).toBeNull();
    expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason: "budget_limit" })).toBeNull();
  });

  it("requires verdicts on completed/blocked/failed and forbids failed on blocked", () => {
    expect(validateRunInvariant({ state: "completed", verdict: null, stopReason: "goal_completed" })).not.toBeNull();
    expect(validateRunInvariant({ state: "blocked", verdict: null, stopReason: "stuck_limit" })).not.toBeNull();
    expect(validateRunInvariant({ state: "blocked", verdict: "failed", stopReason: "stuck_limit" })).not.toBeNull();
    expect(validateRunInvariant({ state: "failed", verdict: "inconclusive", stopReason: "harness_error" })).toBeNull();
  });
});
