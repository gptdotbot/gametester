import { ActionSpecSchema, type ActionSpec } from "../../contracts/action.js";
import type {
  BoundedObservationContext,
  ModelDecision,
  ModelProvider,
} from "./provider.js";

function extractHint(probe: unknown): unknown {
  if (probe === null || typeof probe !== "object") return undefined;
  return (probe as Record<string, unknown>)["hint"];
}

function probeString(probe: unknown, key: string): string | null {
  if (probe === null || typeof probe !== "object") return null;
  const v = (probe as Record<string, unknown>)[key];
  return typeof v === "string" ? v : null;
}

/**
 * Offline deterministic CI/fixture provider. It only uses the fixture's
 * read-only probe hint as data, validates it through the ActionSpec schema,
 * and falls back to safe deterministic inputs. It is not a real model and
 * must never be presented as one; reports label it as a fixture provider.
 * Never navigates.
 */
export class FakeProvider implements ModelProvider {
  readonly name = "fake";
  readonly label = "CI fixture provider (deterministic, offline; not a real model)";
  readonly fixtureProvider = true;
  readonly wantsImage = false;

  constructor(private readonly scripted?: ActionSpec[]) {}

  async decide(input: BoundedObservationContext): Promise<ModelDecision> {
    if (this.scripted) {
      const next = this.scripted[input.stepIndex];
      if (!next) {
        return { plan: [], done: true, confidence: 1, usage: { modelCalls: 1, costUsd: null } };
      }
      return {
        plan: [{ action: next, description: "scripted step" }],
        confidence: 1,
        usage: { modelCalls: 1, promptTokens: 0, completionTokens: 0, costUsd: null },
      };
    }

    const probe = input.observation.probe;
    const screen = probeString(probe, "screen");
    const hint = extractHint(probe);
    if (hint === null || hint === undefined) {
      if (screen === "level2" || screen === "complete" || input.stepIndex > 0) {
        return { plan: [], done: true, confidence: 0.9, usage: { modelCalls: 1, costUsd: null } };
      }
      return {
        plan: [{ action: { kind: "wait", durationMs: 250 }, description: "wait for hint" }],
        confidence: 0.5,
        usage: { modelCalls: 1, costUsd: null },
      };
    }

    const parsed = ActionSpecSchema.safeParse(hint);
    if (!parsed.success) {
      // Invalid hint data: never execute it; wait instead.
      return {
        plan: [{ action: { kind: "wait", durationMs: 200 }, description: "invalid hint ignored" }],
        note: "invalid_hint_rejected",
        confidence: 0.3,
        usage: { modelCalls: 1, costUsd: null },
      };
    }
    const spec = parsed.data;
    if (spec.kind === "reload" && !input.allowReload) {
      return {
        plan: [{ action: { kind: "wait", durationMs: 200 }, description: "reload not allowed" }],
        confidence: 0.3,
        usage: { modelCalls: 1, costUsd: null },
      };
    }
    return {
      plan: [{ action: spec, description: "probe hint" }],
      confidence: 0.95,
      usage: { modelCalls: 1, promptTokens: 0, completionTokens: 0, costUsd: null },
    };
  }
}
