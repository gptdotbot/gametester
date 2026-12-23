import { describe, expect, it } from "vitest";
import type { Finding } from "../../src/contracts/finding.js";
import { validateFindings, type EvidenceUniverse } from "../../src/report/validator.js";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    findingId: "fnd_0001",
    runId: "run_abcd1234",
    class: "confirmed",
    severity: "P1",
    confidence: "high",
    category: "technical",
    title: "Bug",
    description: "Something broke",
    evidenceIds: ["obs_000001"],
    reproduction: null,
    validationNote: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const universe: EvidenceUniverse = {
  runId: "run_abcd1234",
  observationIds: new Set(["obs_000001", "obs_000002"]),
  artifactIds: new Set(["art_abcd1234"]),
  timelineSeqs: new Set([0, 1, 2]),
};

describe("evidence validator", () => {
  it("keeps findings whose evidence references exist in this run", () => {
    const f = finding({ evidenceIds: ["obs_000001", "art_abcd1234", "seq:2"] });
    const result = validateFindings([f], universe);
    expect(result.downgraded).toBe(0);
    expect(result.rejected).toBe(0);
    expect(result.findings[0]!.class).toBe("confirmed");
  });

  it("downgrades claims with missing evidence to hypothesis", () => {
    const f = finding({ evidenceIds: ["obs_999999"] });
    const result = validateFindings([f], universe);
    expect(result.downgraded).toBe(1);
    expect(result.findings[0]!.class).toBe("hypothesis");
    expect(result.findings[0]!.confidence).toBe("low");
    expect(result.findings[0]!.evidenceIds).toEqual([]);
    expect(result.findings[0]!.validationNote).toContain("evidence validation failed");
  });

  it("downgrades claims with empty evidence lists", () => {
    const result = validateFindings([finding({ evidenceIds: [] })], universe);
    expect(result.findings[0]!.class).toBe("hypothesis");
  });

  it("downgrades partially invalid evidence and keeps only valid refs", () => {
    const result = validateFindings([finding({ evidenceIds: ["obs_000001", "obs_bad"] })], universe);
    expect(result.findings[0]!.class).toBe("hypothesis");
    expect(result.findings[0]!.evidenceIds).toEqual(["obs_000001"]);
  });

  it("rejects findings belonging to another run", () => {
    const result = validateFindings([finding({ runId: "run_other000" })], universe);
    expect(result.rejected).toBe(1);
    expect(result.findings).toHaveLength(0);
  });

  it("rejects out-of-range timeline sequence references", () => {
    const result = validateFindings([finding({ evidenceIds: ["seq:99"] })], universe);
    expect(result.findings[0]!.class).toBe("hypothesis");
  });

  it("requires cited observations to appear in the timeline when that map is provided", () => {
    const result = validateFindings([finding({ evidenceIds: ["obs_000001"] })], {
      ...universe,
      timelineObservationIds: new Set(["obs_000002"]),
    });
    expect(result.findings[0]!.class).toBe("hypothesis");
  });

  it("downgrades unregistered artifacts when artifact metadata is provided", () => {
    const result = validateFindings([finding({ evidenceIds: ["art_abcd1234"] })], {
      ...universe,
      artifacts: new Map([["art_abcd1234", { relPath: "shots/a.jpg", registered: false }]]),
    });
    expect(result.findings[0]!.class).toBe("hypothesis");
  });

  it("downgrades an artifact not linked to any observation frame", () => {
    const result = validateFindings([finding({ evidenceIds: ["obs_000001", "art_abcd1234"] })], {
      ...universe,
      artifacts: new Map([["art_abcd1234", { relPath: "shots/a.jpg", registered: true }]]),
      observationArtifacts: new Map([["obs_000001", new Set<string>()]]),
    });
    expect(result.findings[0]!.class).toBe("hypothesis");
  });

  it("downgrades an artifact linked to a different observation than the cited one", () => {
    const result = validateFindings([finding({ evidenceIds: ["obs_000001", "art_abcd1234"] })], {
      ...universe,
      artifacts: new Map([["art_abcd1234", { relPath: "shots/a.jpg", registered: true }]]),
      observationArtifacts: new Map([["obs_000002", new Set(["art_abcd1234"])]]),
    });
    expect(result.findings[0]!.class).toBe("hypothesis");
  });

  it("keeps an artifact linked to a cited observation via captured artifactId", () => {
    const result = validateFindings([finding({ evidenceIds: ["obs_000001", "art_abcd1234"] })], {
      ...universe,
      artifacts: new Map([["art_abcd1234", { relPath: "shots/a.jpg", registered: true }]]),
      observationArtifacts: new Map([["obs_000001", new Set(["art_abcd1234"])]]),
    });
    expect(result.findings[0]!.class).toBe("confirmed");
  });

  it("keeps an artifact linked to a cited observation via matching screenshot relPath", () => {
    const result = validateFindings([finding({ evidenceIds: ["obs_000001", "art_abcd1234"] })], {
      ...universe,
      artifacts: new Map([["art_abcd1234", { relPath: "shots/a.jpg", registered: true }]]),
      observationArtifacts: new Map([["obs_000001", new Set<string>()]]),
      observationScreenshotRelPaths: new Map([["obs_000001", new Set(["shots/a.jpg"])]]),
    });
    expect(result.findings[0]!.class).toBe("confirmed");
  });
});
