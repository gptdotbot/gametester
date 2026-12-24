import { z } from "zod";

export const ThinkingLevelSchema = z.enum(["default", "none", "minimal", "low", "medium", "high", "xhigh"]);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;
export const ApiThinkingLevels = ["none", "minimal", "low", "medium", "high", "xhigh"] as const;
export const OmpThinkingLevels = ["none", "minimal", "low", "medium", "high", "xhigh"] as const;

export function isOpenRouter(baseUrl: string): boolean {
  const url = URL.parse(baseUrl);
  return url?.origin === "https://openrouter.ai";
}

/** Unset/default preserves incumbent behavior. Never retry by dropping an explicit effort. */
export function thinkingRequest(baseUrl: string, level: ThinkingLevel | null | undefined): Record<string, unknown> {
  if (level == null || level === "default") return {};
  if (isOpenRouter(baseUrl)) {
    return {
      reasoning: level === "none" ? { enabled: false } : { effort: level },
      provider: { require_parameters: true },
    };
  }
  return { reasoning_effort: level };
}
