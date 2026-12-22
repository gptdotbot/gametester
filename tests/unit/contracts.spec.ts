import { describe, expect, it } from "vitest";
import {
  ActionSchema,
  ActionSpecSchema,
  StaleObservationError,
  assertFreshObservation,
  actionSignature,
  withObservationId,
} from "../../src/contracts/action.js";
import { PostconditionSchema } from "../../src/contracts/observation.js";
import { RouteSchema } from "../../src/contracts/manifest.js";
import { validateRunInvariant } from "../../src/runner/state-machine.js";

describe("action contract", () => {
  it("accepts a valid tap with observationId", () => {
    const parsed = ActionSchema.parse({
      kind: "tap",
      at: { x: 0.5, y: 0.25 },
      observationId: "obs_000001",
    });
    expect(parsed.kind).toBe("tap");
  });

  it("rejects out-of-range normalized points", () => {
    expect(
      ActionSpecSchema.safeParse({ kind: "tap", at: { x: 1.2, y: 0.5 } }).success,
    ).toBe(false);
    expect(
      ActionSpecSchema.safeParse({ kind: "tap", at: { x: 0.5, y: -0.01 } }).success,
    ).toBe(false);
  });

  it("enforces drag and press duration bounds", () => {
    const base = {
      kind: "drag",
      from: { x: 0, y: 0 },
      to: { x: 1, y: 1 },
    };
    expect(ActionSpecSchema.safeParse({ ...base, durationMs: 49 }).success).toBe(false);
    expect(ActionSpecSchema.safeParse({ ...base, durationMs: 50 }).success).toBe(true);
    expect(ActionSpecSchema.safeParse({ ...base, durationMs: 3000 }).success).toBe(true);
    expect(ActionSpecSchema.safeParse({ ...base, durationMs: 3001 }).success).toBe(false);
    expect(
      ActionSpecSchema.safeParse({ kind: "press", key: "Enter", durationMs: 19 }).success,
    ).toBe(false);
    expect(
      ActionSpecSchema.safeParse({ kind: "press", key: "Enter", durationMs: 20 }).success,
    ).toBe(true);
    expect(
      ActionSpecSchema.safeParse({ kind: "press", key: "Enter", durationMs: 2001 }).success,
    ).toBe(false);
  });

  it("whitelists keys and rejects unknown keys / extra properties", () => {
    expect(
      ActionSpecSchema.safeParse({ kind: "press", key: "KeyZ", durationMs: 100 }).success,
    ).toBe(false);
    expect(
      ActionSpecSchema.safeParse({
        kind: "wait",
        durationMs: 100,
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      ActionSpecSchema.safeParse({ kind: "wait", durationMs: 49 }).success,
    ).toBe(false);
    expect(
      ActionSpecSchema.safeParse({ kind: "wait", durationMs: 10001 }).success,
    ).toBe(false);
  });

  it("rejects arbitrary navigation / evaluate / shell actions", () => {
    for (const bad of [
      { kind: "navigate", url: "https://evil.com" },
      { kind: "evaluate", code: "1+1" },
      { kind: "shell", command: "rm -rf /" },
      { kind: "cdp", method: "Runtime.evaluate" },
    ]) {
      expect(ActionSpecSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("rejects stale observation-bound actions", () => {
    const action = withObservationId(
      { kind: "tap", at: { x: 0.5, y: 0.5 } },
      "obs_000001",
    );
    expect(() => assertFreshObservation(action, "obs_000001")).not.toThrow();
    expect(() => assertFreshObservation(action, "obs_000002")).toThrow(StaleObservationError);
    expect(() => assertFreshObservation(action, null)).toThrow(StaleObservationError);
    expect(
      ActionSchema.safeParse({ kind: "tap", at: { x: 0.5, y: 0.5 } }).success,
    ).toBe(false);
  });

  it("produces stable action signatures", () => {
    expect(actionSignature({ kind: "tap", at: { x: 0.5, y: 0.25 } })).toBe("tap:0.50,0.25");
    expect(actionSignature({ kind: "reload" })).toBe("reload");
  });
});

describe("postcondition contract", () => {
  it("validates supported postcondition shapes", () => {
    expect(PostconditionSchema.safeParse({ type: "textVisible", text: "Seviye 1" }).success).toBe(true);
    expect(
      PostconditionSchema.safeParse({ type: "noHorizontalOverflow", selector: "#start-btn" }).success,
    ).toBe(true);
    expect(
      PostconditionSchema.safeParse({ type: "probe", path: "level", op: "gte", value: 2 }).success,
    ).toBe(true);
    expect(
      PostconditionSchema.safeParse({ type: "pixelChanged", minRatio: 0.01 }).success,
    ).toBe(true);
    expect(PostconditionSchema.safeParse({ type: "navigate", url: "x" }).success).toBe(false);
    expect(
      PostconditionSchema.safeParse({ type: "pixelChanged", minRatio: 2 }).success,
    ).toBe(false);
  });
});

describe("route contract", () => {
  it("requires version 1 and at least one step", () => {
    expect(RouteSchema.safeParse({ version: 1, steps: [] }).success).toBe(false);
    expect(RouteSchema.safeParse({ version: 2, steps: [{ action: { kind: "wait", durationMs: 50 } }] }).success).toBe(false);
    expect(
      RouteSchema.safeParse({
        version: 1,
        steps: [{ action: { kind: "wait", durationMs: 50 }, postcondition: { type: "textVisible", text: "x" } }],
      }).success,
    ).toBe(true);
  });
});

describe("run verdict invariants", () => {
  it("allows time_limit to be passed but never harness_error", () => {
    expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason: "time_limit" })).toBeNull();
    expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason: "goal_completed" })).toBeNull();
    expect(validateRunInvariant({ state: "completed", verdict: "passed", stopReason: "harness_error" })).not.toBeNull();
    expect(validateRunInvariant({ state: "failed", verdict: "passed", stopReason: "harness_error" })).not.toBeNull();
    expect(validateRunInvariant({ state: "cancelled", verdict: "passed", stopReason: "user_cancel" })).not.toBeNull();
    expect(validateRunInvariant({ state: "completed", verdict: "failed", stopReason: "goal_completed" })).toBeNull();
  });
});
