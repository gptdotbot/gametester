import type { ActionSpec } from "../contracts/action.js";
import type {
  Confidence,
  FindingCategory,
  FindingClass,
  Severity,
} from "../contracts/finding.js";
import type { Scenario } from "../contracts/manifest.js";
import type { Observation, Postcondition } from "../contracts/observation.js";

export interface PlannedAction {
  spec: ActionSpec;
  postcondition?: Postcondition;
  description?: string;
  /** Request full-resolution PNG for this action's post-observation. */
  screenshot?: boolean;
}

export interface ProposedFinding {
  class: FindingClass;
  severity: Severity;
  confidence: Confidence;
  category: FindingCategory;
  title: string;
  description: string;
  evidenceIds?: string[];
  reproduction?: string;
}

export interface PolicyMemory {
  goal: string;
  currentScreen: string;
  knownControls: string[];
  /** Last 5 step descriptions. */
  lastSteps: string[];
  findings: string[];
  stepIndex: number;
  lastActionSignature: string | null;
}

export interface ActionResultInfo {
  actionSignature: string;
  description: string;
  dispatched: boolean;
  postconditionOk: boolean | null;
  postconditionDetail: string | null;
  observationBefore: string;
  observationAfter: string | null;
  visualChanged: boolean;
}

export interface ModelUsage {
  modelCalls?: number;
  promptTokens?: number;
  completionTokens?: number;
  costUsd?: number | null;
}

export interface PolicyDecision {
  plan: PlannedAction[];
  done?: boolean;
  stuck?: boolean;
  note?: string;
  source: string;
  confidence?: number;
  findings?: ProposedFinding[];
  modelUsage?: ModelUsage;
}

export interface PolicyContext {
  runId: string;
  runDir: string;
  scenario: Scenario;
  goal: string;
  allowReload: boolean;
  observation: Observation;
  memory: PolicyMemory;
  stepIndex: number;
  remainingActions: number;
  maxActions: number;
}

export interface PlayPolicy {
  readonly name: string;
  readonly wantsImage?: boolean;
  decide(ctx: PolicyContext, signal?: AbortSignal): Promise<PolicyDecision>;
  onActionResult?(result: ActionResultInfo, ctx: PolicyContext): void;
}

export function emptyMemory(goal: string): PolicyMemory {
  return {
    goal,
    currentScreen: "",
    knownControls: [],
    lastSteps: [],
    findings: [],
    stepIndex: 0,
    lastActionSignature: null,
  };
}
