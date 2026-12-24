import { z } from "zod";

export const ActionOutcomeSchema = z.object({
  kind: z.enum(["observed_change", "visual_transition", "no_meaningful_change", "uncertain", "failed", "wait"]),
  guard: z.enum(["passed", "failed", "not_checked"]),
  hashDistance: z.number().int().nonnegative().nullable(),
  pixelRatio: z.number().min(0).max(1).nullable(),
  boardPixelRatio: z.number().min(0).max(1).nullable(),
  visibleChanged: z.boolean(),
  timerChanged: z.boolean(),
  scopeChanged: z.boolean(),
}).strict();

export type ActionOutcome = z.infer<typeof ActionOutcomeSchema>;
