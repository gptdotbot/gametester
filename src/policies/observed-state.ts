import type { ActionSpec } from "../contracts/action.js";
import type { ActionOutcome } from "../contracts/action-outcome.js";
import type { Observation, Postcondition, PostconditionResult } from "../contracts/observation.js";
import { hammingDistance } from "../evidence/screenshots.js";
import type { PolicyMemory } from "./policy.js";

type Display = {
  scene: string;
  status: "failed" | "completed" | "paused" | "menu" | "loading" | null;
  counters: Record<string, number>;
  clocks: Record<string, string>;
  text: string;
  stableText: string;
  sceneKey: string;
  scopeKey: string;
};

export type ObservedState = Omit<Display, "stableText" | "sceneKey" | "scopeKey"> & {
  observationId: string;
  scope: number;
  attempt: number;
};

const LEVEL = /\b(?:level|stage|round|wave|chapter|mission|checkpoint|floor|bölüm|seviye)\s*[:#]?\s*(\d{1,5}(?:[-.]\d{1,4})?)\b/iu;
const COUNTER = /\b(score|points?|moves?|steps?|pieces?|blocks?|remaining|lives?|health|coins?|stars?|kills?|laps?|progress|hamle|puan|parça|can)\s*[:=]?\s*(-?\d{1,8})(?:\s*\/\s*\d{1,8})?\b/giu;
const CLOCK = /\b(time(?:\s+(?:left|remaining|elapsed))?|timer|countdown|duration|süre|zaman)\s*[:=]?\s*((?:\d{1,3}:){1,2}\d{2}|\d{1,5}(?:\.\d+)?\s*(?:seconds?|secs?|s|minutes?|mins?|m|sn))\b/giu;
const CLOCK_ONLY = /\b(?:\d{1,3}:){1,2}\d{2}\b/g;
const END_FAILURE = /\b(?:time['’]?s up|time out|out of time|game over|you lose|defeat|level failed)\b|süre doldu|oyun bitti/iu;
const END_SUCCESS = /\b(?:(?:level|stage|mission|round) (?:complete(?:d)?|cleared)|victory|you win)\b|bölüm tamamlandı/iu;

export function describeVisibleState(obs: Observation): Display {
  const text = obs.textSummary.replace(/\s+/gu, " ").trim().slice(0, 1000);
  const scene = text.match(LEVEL)?.[0] ?? "";
  const status = END_FAILURE.test(text) ? "failed" : END_SUCCESS.test(text) ? "completed" :
    /\b(?:game paused|paused)\b/iu.test(text) ? "paused" :
    /^(?:main menu|menu)(?:\b|$)/iu.test(text) ? "menu" :
    /^loading(?:\b|$)/iu.test(text) ? "loading" : null;
  const counters: Record<string, number> = {};
  for (const match of text.matchAll(COUNTER)) counters[match[1]!.toLowerCase()] = Number(match[2]);
  const clocks: Record<string, string> = {};
  for (const match of text.matchAll(CLOCK)) clocks[match[1]!.toLowerCase()] = match[2]!.replace(/\s+/g, "");
  const stableText = text.replace(CLOCK, "$1 <clock>").replace(CLOCK_ONLY, "<clock>");
  if (Object.keys(clocks).length === 0) {
    const clock = text.match(CLOCK_ONLY)?.[0];
    if (clock) clocks["visible clock"] = clock;
  }
  const visibleLabels = stableText.replace(COUNTER, "$1 <count>").replace(/\d+(?:[.,]\d+)?/g, "#").slice(0, 150);
  const sceneKey = JSON.stringify([obs.url, obs.title, scene ? scene.toLowerCase() : visibleLabels]);
  const scopeKey = JSON.stringify([sceneKey, status, obs.viewportCss]);
  return { scene: scene || obs.title.slice(0, 120), status, counters, clocks, text, stableText, sceneKey, scopeKey };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Only observable transitions. Neither a changed frame nor a satisfied guard proves gameplay success. */
export function classifyActionOutcome(input: {
  action: ActionSpec;
  dispatched: boolean;
  before: Observation;
  after: Observation | null;
  guard?: Postcondition;
  result: PostconditionResult | null;
  pixelRatio?: number | null;
  boardPixelRatio?: number | null;
}): ActionOutcome {
  const { before, after, action, dispatched, result, pixelRatio = null, boardPixelRatio = null } = input;
  const a = describeVisibleState(before);
  const b = after ? describeVisibleState(after) : null;
  const scopeChanged = !!b && (a.scopeKey !== b.scopeKey || countersReset(a, b));
  const visibleChanged = !!b && (scopeChanged || a.stableText !== b.stableText ||
    before.interactiveCount !== after!.interactiveCount);
  const timerChanged = !!b && !same(a.clocks, b.clocks);
  const hashDistance = after?.visualHash && before.visualHash
    ? hammingDistance(before.visualHash, after.visualHash) : null;
  const guard = result === null ? "not_checked" : result.ok ? "passed" : "failed";
  const positivePixelGuard = input.guard?.type === "pixelChanged" && input.guard.minRatio > 0 && result?.ok === true;
  const visibleTransition = (boardPixelRatio !== null && boardPixelRatio > 0) ||
    (positivePixelGuard && pixelRatio !== 0) ||
    (pixelRatio === null && hashDistance !== null && hashDistance > 3);
  let kind: ActionOutcome["kind"];
  if (!dispatched || result?.ok === false) kind = "failed";
  else if (!after) kind = "uncertain";
  else if (action.kind === "wait") kind = "wait";
  else if (visibleChanged) kind = "observed_change";
  else if (timerChanged) kind = "uncertain";
  else if (visibleTransition) kind = "visual_transition";
  else if (pixelRatio === 0 && (hashDistance === null || hashDistance <= 3)) kind = "no_meaningful_change";
  else kind = "uncertain";
  return { kind, guard, hashDistance, pixelRatio, boardPixelRatio, visibleChanged, timerChanged, scopeChanged };
}

function clockSeconds(value: string | undefined): number | null {
  if (!value) return null;
  if (value.includes(":")) return value.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  const scalar = Number.parseFloat(value);
  return Number.isFinite(scalar) ? scalar * (/m(?:in)?(?:ute)?s?$/i.test(value) ? 60 : 1) : null;
}

function countersReset(previous: Pick<Display, "clocks" | "counters">, next: Display): boolean {
  const clockRaised = Object.entries(next.clocks).some(([key, value]) => {
    const before = clockSeconds(previous.clocks[key]), after = clockSeconds(value);
    return before !== null && after !== null && after > before + 1;
  });
  return clockRaised && Object.entries(next.counters).some(([key, value]) => {
    return /^(?:moves?|steps?|score|points?|hamle|puan)$/i.test(key) &&
      typeof previous.counters[key] === "number" && previous.counters[key]! > value;
  });
}

/** Always derive current progress from the latest observed view, never from a model's pre-action guess. */
export function refreshObservedMemory(memory: PolicyMemory, obs: Observation): void {
  const next = describeVisibleState(obs);
  const previous = memory.observedState;
  const previousKey = memory.observedSceneKey;
  const sameScene = previousKey === next.sceneKey;
  const newAttempt = !!previous && sameScene && (
    previous.status === "failed" && next.status === null || countersReset(previous, next));
  const scopeChanged = !previous || newAttempt || memory.observedScopeKey !== next.scopeKey;
  if (scopeChanged) {
    if (newAttempt) memory.retryEvidence = (memory.observedEffects ?? []).slice(-3);
    else if (!sameScene) memory.retryEvidence = [];
    memory.lastSteps = [];
    memory.failedMoves = [];
    memory.lastActionSignature = null;
    memory.levelStrategy = undefined;
    memory.progressHypothesis = undefined;
    if (newAttempt || !sameScene) memory.observedEffects = [];
  }
  if (memory.progressHypothesis?.observationId !== obs.observationId) memory.progressHypothesis = undefined;
  if (previous && previous.observationId !== obs.observationId) memory.levelStrategy = undefined;
  memory.observedSceneKey = next.sceneKey;
  memory.observedScopeKey = next.scopeKey;
  const { stableText: _stable, sceneKey: _scene, scopeKey: _scope, ...display } = next;
  memory.observedState = {
    ...display, observationId: obs.observationId,
    scope: previous ? previous.scope + Number(scopeChanged) : 1,
    attempt: previous && sameScene ? previous.attempt + Number(newAttempt) : 1,
  };
  memory.currentScreen = [next.scene, next.status].filter(Boolean).join(" — ").slice(0, 200);
  memory.knownControls = obs.interactiveCount > 0 ? ["interactive elements visible"] : [];
  memory.levelProgress = [
    next.scene && ("Visible screen: " + next.scene),
    next.status && ("Visible status: " + next.status),
    ...Object.entries(next.counters).map(([key, value]) => key + ": " + value),
    ...Object.entries(next.clocks).map(([key, value]) => key + ": " + value),
    !next.text && "No visible DOM progress data; use the current screenshot.",
  ].filter(Boolean).join("; ").slice(0, 700);
}

/** Only independently observed non-clock movement breaks the stagnation streak. */
export function indicatesBoardProgress(outcome: ActionOutcome): boolean {
  return outcome.kind === "observed_change" ||
    (outcome.kind === "visual_transition" && outcome.boardPixelRatio !== null &&
      outcome.boardPixelRatio > 0 && !outcome.timerChanged);
}

export function recordObservedAction(
  memory: PolicyMemory, outcome: ActionOutcome, action: ActionSpec, signature: string,
  description: string, before: Observation, after: Observation,
): void {
  const observed = indicatesBoardProgress(outcome);
  // A failure belongs to the board that was actually observed, not to every
  // future use of the same coordinate.
  if (observed || outcome.scopeChanged || outcome.visibleChanged) memory.failedMoves = [];
  const tags: Record<ActionOutcome["kind"], string> = {
    observed_change: "OBSERVED_CHANGE", visual_transition: "VISUAL_TRANSITION",
    no_meaningful_change: "NO_CHANGE", uncertain: "UNCERTAIN", failed: "GUARD_OR_INPUT_FAILED", wait: "WAIT",
  };
  const note = outcome.scopeChanged ? action.kind + " — visible screen changed; use current view."
    : signature + " — " + description;
  memory.lastSteps = [...memory.lastSteps, "[" + tags[outcome.kind] + "] " + note.slice(0, 180)].slice(-20);
  if (outcome.kind === "no_meaningful_change" && action.kind !== "wait" && !outcome.scopeChanged) {
    memory.failedMoves = [...(memory.failedMoves ?? []), note.slice(0, 160)].slice(-10);
  }
  if (observed && !outcome.scopeChanged) {
    const a = describeVisibleState(before), b = describeVisibleState(after);
    const changed = Object.keys(b.counters).filter(key => a.counters[key] !== b.counters[key]);
    const effect = action.kind + (changed.length ? " changed visible " + changed.join(", ") : " produced a visible transition");
    memory.observedEffects = [...(memory.observedEffects ?? []).filter(item => item !== effect), effect].slice(-5);
  }
  memory.lastOutcome = { ...outcome, observationId: after.observationId };
}
