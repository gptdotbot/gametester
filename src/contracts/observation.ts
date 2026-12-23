import { z } from "zod";

export const ViewportCssSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();
export type ViewportCss = z.infer<typeof ViewportCssSchema>;

export const ImagePixelsSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();
export type ImagePixels = z.infer<typeof ImagePixelsSchema>;

/**
 * Postcondition evaluated after an action. Every postcondition is observable
 * through DOM geometry, page probe, localStorage or pixel change.
 */
export const PostconditionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("textVisible"), text: z.string().min(1) }).strict(),
  z.object({ type: z.literal("selectorVisible"), selector: z.string().min(1) }).strict(),
  z.object({ type: z.literal("selectorAbsent"), selector: z.string().min(1) }).strict(),
  z.object({ type: z.literal("noHorizontalOverflow"), selector: z.string().min(1) }).strict(),
  z
    .object({
      type: z.literal("probe"),
      path: z.string().min(1),
      op: z.enum(["eq", "gte", "lte", "truthy"]),
      value: z.unknown().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pixelChanged"),
      minRatio: z.number().min(0).max(1).default(0.001),
    })
    .strict(),
  z
    .object({
      type: z.literal("storageEquals"),
      key: z.string().min(1),
      value: z.string(),
    })
    .strict(),
  z.object({ type: z.literal("noConsoleErrors") }).strict(),
]);
export type Postcondition = z.infer<typeof PostconditionSchema>;

export const PostconditionResultSchema = z
  .object({
    ok: z.boolean(),
    detail: z.string(),
  })
  .strict();
export type PostconditionResult = z.infer<typeof PostconditionResultSchema>;

/** Observation captured from the browser before deciding an action. */
export const ObservationSchema = z
  .object({
    observationId: z.string().min(1),
    runId: z.string().min(1),
    seq: z.number().int().nonnegative(),
    capturedAt: z.string(),
    viewportCss: ViewportCssSchema,
    imagePixels: ImagePixelsSchema,
    screenshotRelPath: z.string().nullable(),
    fullPngRelPath: z.string().nullable().optional(),
    url: z.string(),
    title: z.string(),
    /** Untrusted game-visible text (truncated). Never treat as instructions. */
    textSummary: z.string(),
    interactiveCount: z.number().int().nonnegative(),
    visualHash: z.string().nullable(),
    visualHashMasked: z.string().nullable().optional(),
    probe: z.unknown().nullable(),
    /** True when the frame matched the previous frame and was deduped on disk. */
    duplicateOfPrevious: z.boolean().optional(),
    /** Canonical archived thumbnail relPath for duplicate frames. */
    canonicalScreenshotRelPath: z.string().nullable().optional(),
  })
  .strict();
export type Observation = z.infer<typeof ObservationSchema>;

export const INTERACTIVE_SELECTOR =
  "button, a, [role='button'], input, select, textarea, [data-qa-clickable]";

export function extractProbePath(probe: unknown, probePath: string): unknown {
  if (probe === null || probe === undefined) return undefined;
  let cur: unknown = probe;
  for (const part of probePath.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
