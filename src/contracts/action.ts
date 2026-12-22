import { z } from "zod";

/** Normalized point in [0, 1] x [0, 1]. */
export const PointSchema = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
  })
  .strict();
export type Point = z.infer<typeof PointSchema>;

/**
 * Keys the agent is allowed to press. Arbitrary keys / shortcuts are rejected.
 */
export const WHITELISTED_KEYS = [
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Enter",
  "Space",
  "Escape",
  "Tab",
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyP",
  "KeyR",
  "Digit1",
  "Digit2",
  "Digit3",
] as const;
export type WhitelistedKey = (typeof WHITELISTED_KEYS)[number];

export const KEY_TO_PLAYWRIGHT: Record<WhitelistedKey, string> = {
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Enter: "Enter",
  Space: "Space",
  Escape: "Escape",
  Tab: "Tab",
  KeyW: "w",
  KeyA: "a",
  KeyS: "s",
  KeyD: "d",
  KeyP: "p",
  KeyR: "r",
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
};

const TapSpecSchema = z
  .object({
    kind: z.literal("tap"),
    at: PointSchema,
  })
  .strict();

const DragSpecSchema = z
  .object({
    kind: z.literal("drag"),
    from: PointSchema,
    to: PointSchema,
    durationMs: z.number().int().min(50).max(3000),
  })
  .strict();

const PressSpecSchema = z
  .object({
    kind: z.literal("press"),
    key: z.enum(WHITELISTED_KEYS),
    durationMs: z.number().int().min(20).max(2000),
  })
  .strict();

const WaitSpecSchema = z
  .object({
    kind: z.literal("wait"),
    durationMs: z.number().int().min(50).max(10000),
  })
  .strict();

const ReloadSpecSchema = z
  .object({
    kind: z.literal("reload"),
  })
  .strict();

/** Declarative action without observation binding (what a model/policy may propose). */
export const ActionSpecSchema = z.discriminatedUnion("kind", [
  TapSpecSchema,
  DragSpecSchema,
  PressSpecSchema,
  WaitSpecSchema,
  ReloadSpecSchema,
]);
export type ActionSpec = z.infer<typeof ActionSpecSchema>;

/** Declarative action bound to the observation it was decided from. */
export const ActionSchema = z.discriminatedUnion("kind", [
  TapSpecSchema.extend({ observationId: z.string().min(1) }).strict(),
  DragSpecSchema.extend({ observationId: z.string().min(1) }).strict(),
  PressSpecSchema.extend({ observationId: z.string().min(1) }).strict(),
  WaitSpecSchema.extend({ observationId: z.string().min(1) }).strict(),
  ReloadSpecSchema.extend({ observationId: z.string().min(1) }).strict(),
]);
export type Action = z.infer<typeof ActionSchema>;

export class StaleObservationError extends Error {
  readonly code = "conflict";
  constructor(
    public readonly actionObservationId: string,
    public readonly latestObservationId: string | null,
  ) {
    super(
      `Stale action: observationId=${actionObservationId} does not match latest=${latestObservationId ?? "none"}`,
    );
    this.name = "StaleObservationError";
  }
}

export function withObservationId(spec: ActionSpec, observationId: string): Action {
  return { ...spec, observationId } as Action;
}

/** Reject an action that was decided from an outdated observation. */
export function assertFreshObservation(
  action: Pick<Action, "observationId">,
  latestObservationId: string | null,
): void {
  if (!latestObservationId || action.observationId !== latestObservationId) {
    throw new StaleObservationError(action.observationId, latestObservationId);
  }
}

export function actionSignature(spec: ActionSpec): string {
  switch (spec.kind) {
    case "tap":
      return `tap:${spec.at.x.toFixed(2)},${spec.at.y.toFixed(2)}`;
    case "drag":
      return `drag:${spec.from.x.toFixed(2)},${spec.from.y.toFixed(2)}->${spec.to.x.toFixed(2)},${spec.to.y.toFixed(2)}`;
    case "press":
      return `press:${spec.key}`;
    case "wait":
      return `wait:${spec.durationMs}`;
    case "reload":
      return "reload";
  }
}
