import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_PRESETS, BUILTIN_PROFILES, validateManifestObject } from "../../src/contracts/manifest.js";
import type { Finding } from "../../src/contracts/finding.js";
import type { Run } from "../../src/contracts/run.js";
import YAML from "yaml";
import { SAMPLE_MANIFEST, removeDir, tempDir } from "../helpers.js";
import { buildManifestJson, writeRunExports } from "../../src/report/exporter.js";
import type { ReportMetrics } from "../../src/report/markdown.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

function sampleInput() {
  const manifest = validateManifestObject(YAML.parse(fs.readFileSync(SAMPLE_MANIFEST, "utf-8"))).manifest;
  const scenario = manifest.scenarios.find((s) => s.id === "dom-menu-mobile")!;
  const profile = BUILTIN_PROFILES.find((p) => p.id === "mobile-portrait")!;
  const preset = BUILTIN_PRESETS.find((p) => p.id === "default")!;
  const run: Run = {
    runId: "run_abcd1234",
    batchId: "bat_abcd1234",
    projectId: manifest.projectId,
    targetId: "dom-menu",
    scenarioId: scenario.id,
    presetId: preset.id,
    profileId: profile.id,
    mode: "replay",
    state: "completed",
    verdict: "failed",
    stopReason: "goal_completed",
    leaseOwner: null,
    leaseGeneration: 1,
    lastCheckpointSeq: 5,
    elapsedWallMs: 2500,
    actionsCount: 2,
    modelCallsCount: 0,
    artifactBytes: 12345,
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:02.500Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    errorMessage: null,
    cancelRequested: false,
  };
  const findings: Finding[] = [
    {
      findingId: "fnd_low",
      runId: run.runId,
      class: "observed_once",
      severity: "P3",
      confidence: "medium",
      category: "technical",
      title: "Low severity",
      description: "minor",
      evidenceIds: ["obs_000001"],
      createdAt: "2026-01-01T00:00:01.000Z",
    },
    {
      findingId: "fnd_high",
      runId: run.runId,
      class: "confirmed",
      severity: "P1",
      confidence: "high",
      category: "ux",
      title: "High severity",
      description: "important",
      evidenceIds: ["obs_000001", "obs_000002"],
      createdAt: "2026-01-01T00:00:02.000Z",
    },
  ];
  const metrics: ReportMetrics = {
    elapsedWallMs: 2500,
    actionsCount: 2,
    modelCallsCount: 0,
    artifactBytes: 12345,
    observations: 3,
    consoleEvents: 1,
    consoleErrors: 0,
    pageErrors: 0,
    networkNon2xx: 0,
    networkFailed: 0,
    networkBlockedByPolicy: 2,
    screenshotsSaved: 3,
    screenshotsDropped: 0,
    postconditionChecks: 2,
    postconditionFailures: 1,
    findingsBySeverity: { P0: 0, P1: 1, P2: 0, P3: 1 },
    findingsByClass: { confirmed: 1, observed_once: 1 },
    perf: null,
    modelProvider: null,
    modelTokens: null,
    budgetLimits: {
      maxWallMs: 60000,
      maxActions: 50,
      maxModelCalls: 0,
      maxArtifactBytes: 25000000,
      maxIdleMs: 15000,
    },
  };
  return { run, manifest, scenario, profile, preset, findings, metrics };
}

describe("report exporter", () => {
  it("writes the six-section report and JSON artifacts", () => {
    const dir = tempDir("gqa-export-");
    dirs.push(dir);
    const input = sampleInput();
    const built = writeRunExports({
      ...input,
      buildDigest: "a".repeat(64),
      targetType: "static-dir",
      targetUrlRedacted: "http://127.0.0.1:1234/index.html?token=%5BREDACTED%5D",
      runDir: dir,
    });
    const md = built.reportMarkdown;
    for (const heading of [
      "## 1. Status / Build / Profile",
      "## 2. Scope",
      "## 3. P0–P3 Findings",
      "## 4. Technical Metrics vs UX Separation",
      "## 5. Open Items",
      "## 6. Limitations",
    ]) {
      expect(md).toContain(heading);
    }
    expect(md).toContain("Chromium mobile emulation");
    expect(md.indexOf("fnd_high")).toBeLessThan(md.indexOf("fnd_low"));
    expect(md).toContain("Third-party requests blocked by policy are not counted as game bugs");
    expect(fs.existsSync(path.join(dir, "report.md"))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "findings.json"), "utf-8"))).toHaveLength(2);
    const manifestJson = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8"));
    expect(manifestJson.run.runId).toBe("run_abcd1234");
    expect(manifestJson.environment.mobileEmulationNote).toContain("emulation");
    expect(fs.existsSync(path.join(dir, "metrics.json"))).toBe(true);
    expect(built.files.map((f) => f.relPath)).toEqual([
      "report.md",
      "findings.json",
      "manifest.json",
      "metrics.json",
    ]);
  });

  it("does not leak secrets into manifest.json", () => {
    const input = sampleInput();
    const json = buildManifestJson({
      ...input,
      buildDigest: null,
      targetType: "https-url",
      targetUrlRedacted: "https://game.example.com/play?token=%5BREDACTED%5D",
      runDir: tempDir("gqa-export-"),
    });
    const text = JSON.stringify(json);
    expect(text).not.toContain("apiKey");
    expect(text).not.toContain("storageState");
  });
});
