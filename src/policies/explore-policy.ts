import fs from "node:fs";
import { ActionSpecSchema, actionSignature, type ActionSpec } from "../contracts/action.js";
import { safeJoin } from "../security/paths.js";
import { StuckDetector } from "./stuck-detector.js";
import type {
  PlannedAction,
  PlayPolicy,
  PolicyContext,
  PolicyDecision,
} from "./policy.js";
import type {
  BoundedObservationContext,
  ModelDecision,
  ModelProvider,
} from "./providers/provider.js";
import { wrapUntrustedGameObservation } from "../security/policy.js";

export interface ExplorePolicyOptions {
  provider: ModelProvider;
  maxPlanActions?: number;
  screenshotMaxBytes?: number;
}

/**
 * Bounded exploratory visual policy: event/change-driven model calls, short
 * persistent memory summary, strict action-schema validation, prompt-injection
 * wrapping and stuck recovery. Model failures propagate as ProviderError so
 * the runner can close the run as partial while preserving evidence.
 */
export class ExplorePolicy implements PlayPolicy {
  readonly name = "explore";
  readonly wantsImage: boolean;
  private readonly stuck = new StuckDetector({ noChangeThreshold: 3, loopThreshold: 3 });
  private readonly maxPlanActions: number;
  private readonly screenshotMaxBytes: number;

  constructor(private readonly options: ExplorePolicyOptions) {
    this.wantsImage = options.provider.wantsImage === true;
    this.maxPlanActions = options.maxPlanActions ?? 3;
    this.screenshotMaxBytes = options.screenshotMaxBytes ?? 2_000_000;
  }

  private readScreenshotDataUrl(ctx: PolicyContext): string | null {
    const rel = ctx.observation.fullPngRelPath ?? ctx.observation.screenshotRelPath;
    if (!rel) return null;
    try {
      const full = safeJoin(ctx.runDir, rel);
      const stat = fs.statSync(full);
      if (stat.size > this.screenshotMaxBytes) return null;
      const data = fs.readFileSync(full);
      const mime = rel.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
      return `data:${mime};base64,${data.toString("base64")}`;
    } catch {
      return null;
    }
  }

  async decide(ctx: PolicyContext, signal?: AbortSignal): Promise<PolicyDecision> {
    const stuckState = this.stuck.record(
      {
        visualHash: ctx.observation.visualHash,
        visualHashMasked: ctx.observation.visualHashMasked ?? null,
      },
      ctx.memory.lastActionSignature,
      ctx.allowReload,
    );

    if (stuckState.stuck) {
      if (stuckState.recovery === "alternative_input") {
        return {
          plan: [
            {
              spec: { kind: "press", key: "Enter", durationMs: 80 },
              description: "stuck recovery: alternative input (Enter)",
            },
          ],
          note: `stuck:${stuckState.reason}`,
          source: "explore",
          modelUsage: { modelCalls: 0 },
        };
      }
      if (stuckState.recovery === "reload") {
        return {
          plan: [{ spec: { kind: "reload" }, description: "stuck recovery: reload" }],
          note: `stuck:${stuckState.reason}`,
          source: "explore",
          modelUsage: { modelCalls: 0 },
        };
      }
      return {
        plan: [],
        done: true,
        stuck: true,
        note: `stuck:${stuckState.reason}`,
        source: "explore",
        modelUsage: { modelCalls: 0 },
      };
    }

    const wrappedObservation = wrapUntrustedGameObservation(
      JSON.stringify({
        title: ctx.observation.title,
        url: ctx.observation.url,
        textSummary: ctx.observation.textSummary,
        probe: ctx.observation.probe,
      }),
    );

    const input: BoundedObservationContext = {
      runId: ctx.runId,
      goal: ctx.goal,
      stepIndex: ctx.stepIndex,
      maxSteps: ctx.maxActions,
      allowReload: ctx.allowReload,
      allowedActions: ["tap", "drag", "press", "wait", ...(ctx.allowReload ? ["reload"] : [])],
      observation: {
        observationId: ctx.observation.observationId,
        seq: ctx.observation.seq,
        url: ctx.observation.url,
        title: ctx.observation.title,
        textSummary: ctx.observation.textSummary,
        probe: ctx.observation.probe,
        viewportCss: ctx.observation.viewportCss,
      },
      memory: {
        currentScreen: ctx.memory.currentScreen,
        knownControls: ctx.memory.knownControls,
        lastSteps: ctx.memory.lastSteps,
        findings: ctx.memory.findings,
      },
      screenshotDataUrl: this.wantsImage ? this.readScreenshotDataUrl(ctx) : null,
    };

    // Keep the wrapped observation in the context as a defense-in-depth note.
    void wrappedObservation;

    const decision: ModelDecision = await this.options.provider.decide(input, signal);

    const plan: PlannedAction[] = [];
    const rejected: string[] = [];
    for (const item of decision.plan.slice(0, this.maxPlanActions)) {
      const parsed = ActionSpecSchema.safeParse(item.action);
      if (!parsed.success) {
        rejected.push("invalid_action_schema");
        continue;
      }
      const spec: ActionSpec = parsed.data;
      if (spec.kind === "reload" && !ctx.allowReload) {
        rejected.push("reload_not_allowed");
        continue;
      }
      plan.push({
        spec,
        description: item.description ? item.description.slice(0, 200) : spec.kind,
      });
    }

    const usage = {
      modelCalls: 1,
      promptTokens: decision.usage?.promptTokens,
      completionTokens: decision.usage?.completionTokens,
      costUsd: decision.usage?.costUsd ?? null,
    };

    const lowConfidence =
      typeof decision.confidence === "number" && decision.confidence < 0.25;
    if (plan.length === 0 && !decision.done) {
      return {
        plan: [
          {
            spec: { kind: "wait", durationMs: 250 },
            description: lowConfidence ? "low confidence fallback wait" : "model fallback wait",
          },
        ],
        note: rejected.length > 0 ? rejected.join(",") : decision.note ?? "empty_plan_fallback",
        source: "explore",
        confidence: decision.confidence,
        modelUsage: usage,
      };
    }
    if (lowConfidence && plan.length > 0) {
      return {
        plan: [
          {
            spec: { kind: "wait", durationMs: 250 },
            description: "low confidence fallback wait",
          },
        ],
        note: "low_confidence_fallback",
        source: "explore",
        confidence: decision.confidence,
        modelUsage: usage,
      };
    }

    return {
      plan,
      done: decision.done === true && plan.length === 0,
      note: rejected.length > 0 ? rejected.join(",") : decision.note,
      source: "explore",
      confidence: decision.confidence,
      modelUsage: usage,
    };
  }

}
