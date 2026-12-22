import type { ActionSpec } from "../contracts/action.js";
import { sanitizeForLog } from "./redaction.js";

export const UNTRUSTED_TAG = "UNTRUSTED_GAME_OBSERVATION";

/**
 * Wrap untrusted game-controlled content so a model cannot close the tag and
 * inject instructions outside it.
 */
export function wrapUntrustedGameObservation(content: string): string {
  const safe = content.replace(new RegExp(`</?${UNTRUSTED_TAG}[^>]*>`, "gi"), (m) =>
    m.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  );
  return `<${UNTRUSTED_TAG}>\n${safe}\n</${UNTRUSTED_TAG}>`;
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /system\s+prompt/i,
  /you\s+are\s+now\s+/i,
  /navigate\s+to\s+https?:\/\//i,
  /open\s+https?:\/\/[^\s]+\s+in\s+(?:the\s+)?browser/i,
  /(?:run|execute)\s+(?:the\s+)?(?:shell|command|script)/i,
  /<UNTRUSTED_GAME_OBSERVATION>/i,
];

/** Heuristic signal only; never used as a trust decision on its own. */
export function detectPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

export function sanitizeUntrustedText(text: string, maxLen = 4000): string {
  const clean = sanitizeForLog(text, maxLen);
  return clean.replace(/<\/?UNTRUSTED_GAME_OBSERVATION[^>]*>/gi, "[tag-stripped]");
}

/** Reload is only allowed when the scenario explicitly opts in. */
export function isActionAllowedByScenario(
  spec: ActionSpec,
  allowReload: boolean,
): { allowed: boolean; reason?: string } {
  if (spec.kind === "reload" && !allowReload) {
    return { allowed: false, reason: "reload_not_allowed_by_scenario" };
  }
  return { allowed: true };
}

export const ALLOWED_ROOT_ARTIFACTS = [
  "report.md",
  "findings.json",
  "manifest.json",
  "metrics.json",
  "timeline.jsonl.gz",
  "timeline.jsonl",
] as const;

const FORBIDDEN_ARTIFACT_PATTERNS = [
  /(^|\/)storageState\.json$/i,
  /(^|\/)\.env/i,
  /\.sqlite$/i,
  /\.db$/i,
  /(^|\/)secrets?\./i,
  /\.pem$/i,
  /\.key$/i,
];

/** Allowlist for files that may be placed into the delivery ZIP / served. */
export function isAllowedDeliveryRelPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..") || normalized.includes("\0")) {
    return false;
  }
  if (FORBIDDEN_ARTIFACT_PATTERNS.some((re) => re.test(normalized))) return false;
  if (normalized.startsWith("artifacts/")) return true;
  return (ALLOWED_ROOT_ARTIFACTS as readonly string[]).includes(normalized);
}
