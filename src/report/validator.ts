import type { Finding } from "../contracts/finding.js";

export interface EvidenceUniverse {
  runId: string;
  observationIds: ReadonlySet<string>;
  artifactIds: ReadonlySet<string>;
  timelineSeqs: ReadonlySet<number>;
}

export interface ValidationSummary {
  findings: Finding[];
  downgraded: number;
  rejected: number;
  notes: string[];
}

function isValidEvidenceRef(ref: string, universe: EvidenceUniverse): boolean {
  if (ref.startsWith("obs_")) return universe.observationIds.has(ref);
  if (ref.startsWith("art_")) return universe.artifactIds.has(ref);
  if (ref.startsWith("seq:")) {
    const n = Number(ref.slice(4));
    return Number.isInteger(n) && universe.timelineSeqs.has(n);
  }
  return false;
}

/**
 * Evidence validator: every finding must belong to this run and cite at least
 * one existing observation/artifact/timeline event. Findings with missing or
 * invalid evidence are downgraded to `hypothesis` (never silently confirmed).
 * Findings from another run are rejected.
 */
export function validateFindings(findings: Finding[], universe: EvidenceUniverse): ValidationSummary {
  const out: Finding[] = [];
  let downgraded = 0;
  let rejected = 0;
  const notes: string[] = [];

  for (const f of findings) {
    if (f.runId !== universe.runId) {
      rejected++;
      notes.push(`${f.findingId}: rejected (runId mismatch)`);
      continue;
    }
    const validRefs = f.evidenceIds.filter((ref) => isValidEvidenceRef(ref, universe));
    const invalidRefs = f.evidenceIds.filter((ref) => !isValidEvidenceRef(ref, universe));
    if (validRefs.length === 0 || invalidRefs.length > 0) {
      const wasHypothesis = f.class === "hypothesis";
      const updated: Finding = {
        ...f,
        class: "hypothesis",
        confidence: "low",
        category: "hypothesis",
        evidenceIds: validRefs,
        validationNote: `evidence validation failed (${invalidRefs.length} invalid, ${validRefs.length} valid)`,
      };
      if (!wasHypothesis) downgraded++;
      out.push(updated);
      notes.push(`${f.findingId}: downgraded to hypothesis`);
    } else {
      out.push(f);
    }
  }
  return { findings: out, downgraded, rejected, notes };
}
