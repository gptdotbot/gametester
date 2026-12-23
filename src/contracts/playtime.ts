import type { Preset } from "./manifest.js";

// Keep this self-contained so the offline client can use the same calculation.
export function scalePreset(preset: Preset, minutes?: number): Preset {
  if (minutes === undefined) return preset;
  return {
    ...preset,
    maxWallMs: minutes * 60_000,
    maxActions: Math.max(preset.maxActions, minutes * 40),
    maxModelCalls: Math.max(preset.maxModelCalls, minutes * 15),
    maxArtifactBytes: Math.max(preset.maxArtifactBytes, Math.min(500_000_000, minutes * 4_000_000)),
    maxIdleMs: Math.max(preset.maxIdleMs, 30_000),
  };
}
