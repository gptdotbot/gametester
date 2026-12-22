import { z } from "zod";

export const FINDING_CLASSES = [
  "confirmed",
  "observed_once",
  "not_reproduced",
  "hypothesis",
  "harness_error",
  "environment_limited",
  "UX_review",
] as const;
export const FindingClassSchema = z.enum(FINDING_CLASSES);
export type FindingClass = z.infer<typeof FindingClassSchema>;

export const SEVERITIES = ["P0", "P1", "P2", "P3"] as const;
export const SeveritySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof SeveritySchema>;

export const CONFIDENCES = ["high", "medium", "low"] as const;
export const ConfidenceSchema = z.enum(CONFIDENCES);
export type Confidence = z.infer<typeof ConfidenceSchema>;

export const FINDING_CATEGORIES = ["technical", "ux", "environment", "hypothesis"] as const;
export const FindingCategorySchema = z.enum(FINDING_CATEGORIES);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const FindingSchema = z
  .object({
    findingId: z.string().min(1),
    runId: z.string().min(1),
    class: FindingClassSchema,
    severity: SeveritySchema,
    confidence: ConfidenceSchema,
    category: FindingCategorySchema,
    title: z.string().min(1),
    description: z.string().min(1),
    /** observationId, artifactId or "seq:<n>" references inside this run. */
    evidenceIds: z.array(z.string().min(1)),
    reproduction: z.string().nullable().optional(),
    validationNote: z.string().nullable().optional(),
    createdAt: z.string(),
  })
  .strict();
export type Finding = z.infer<typeof FindingSchema>;

export function severityRank(s: Severity): number {
  return { P0: 0, P1: 1, P2: 2, P3: 3 }[s];
}
