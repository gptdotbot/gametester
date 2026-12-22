import { z } from "zod";

export const RUN_STATES = [
  "queued",
  "preparing",
  "running",
  "collecting",
  "completed",
  "blocked",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export const RunStateSchema = z.enum(RUN_STATES);
export type RunState = z.infer<typeof RunStateSchema>;

export const VERDICTS = ["passed", "failed", "partial", "inconclusive"] as const;
export const VerdictSchema = z.enum(VERDICTS);
export type Verdict = z.infer<typeof VerdictSchema>;

export const STOP_REASONS = [
  "time_limit",
  "goal_completed",
  "budget_limit",
  "unsafe_navigation",
  "harness_error",
  "worker_lost",
  "user_cancel",
  "target_unreachable",
  "stuck_limit",
] as const;
export const StopReasonSchema = z.enum(STOP_REASONS);
export type StopReason = z.infer<typeof StopReasonSchema>;

export const TERMINAL_STATES: readonly RunState[] = [
  "completed",
  "blocked",
  "failed",
  "cancelled",
  "interrupted",
];

export const RunSchema = z
  .object({
    runId: z.string().min(1),
    batchId: z.string().min(1),
    projectId: z.string().min(1),
    targetId: z.string().min(1),
    scenarioId: z.string().min(1),
    presetId: z.string().min(1),
    profileId: z.string().min(1),
    mode: z.enum(["smoke", "replay", "explore"]),
    state: RunStateSchema,
    verdict: VerdictSchema.nullable(),
    stopReason: StopReasonSchema.nullable(),
    leaseOwner: z.string().nullable(),
    leaseGeneration: z.number().int().nonnegative(),
    lastCheckpointSeq: z.number().int().nonnegative(),
    elapsedWallMs: z.number().int().nonnegative(),
    actionsCount: z.number().int().nonnegative(),
    modelCallsCount: z.number().int().nonnegative(),
    artifactBytes: z.number().int().nonnegative(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    errorMessage: z.string().nullable().optional(),
    cancelRequested: z.boolean().optional(),
  })
  .strict();
export type Run = z.infer<typeof RunSchema>;

export const BatchSchema = z
  .object({
    batchId: z.string(),
    projectId: z.string(),
    targetId: z.string(),
    scenarioId: z.string(),
    presetId: z.string(),
    idempotencyKey: z.string().nullable(),
    payloadHash: z.string(),
    createdAt: z.string(),
  })
  .strict();
export type Batch = z.infer<typeof BatchSchema>;

export function isTerminalState(state: RunState): boolean {
  return TERMINAL_STATES.includes(state);
}
