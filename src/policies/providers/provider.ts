import type { ActionSpec } from "../../contracts/action.js";
import type { Observation } from "../../contracts/observation.js";
import type { PolicyMemory } from "../policy.js";

export interface BoundedObservationContext {
  runId: string;
  goal: string;
  stepIndex: number;
  maxSteps: number;
  allowReload: boolean;
  allowedActions: string[];
  /** Untrusted observation. Strings are wrapped as <UNTRUSTED_GAME_OBSERVATION>. */
  observation: {
    observationId: string;
    seq: number;
    url: string;
    title: string;
    textSummary: string;
    probe: unknown;
    viewportCss: { width: number; height: number };
  };
  memory: Pick<PolicyMemory, "currentScreen" | "knownControls" | "lastSteps" | "findings">;
  screenshotDataUrl: string | null;
}

export interface ModelPlannedAction {
  action: ActionSpec;
  description?: string;
}

export interface ModelDecision {
  plan: ModelPlannedAction[];
  done?: boolean;
  note?: string;
  confidence?: number;
  usage?: {
    modelCalls?: number;
    promptTokens?: number;
    completionTokens?: number;
    costUsd?: number | null;
  };
}

export interface ModelProvider {
  readonly name: string;
  readonly wantsImage?: boolean;
  decide(input: BoundedObservationContext, signal?: AbortSignal): Promise<ModelDecision>;
}

export class ProviderError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly retryAfterMs: number | null;
  constructor(message: string, opts: { code?: string; status?: number | null; retryAfterMs?: number | null } = {}) {
    super(message);
    this.name = "ProviderError";
    this.code = opts.code ?? "provider_error";
    this.status = opts.status ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
}
