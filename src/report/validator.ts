import type { Finding } from "../contracts/finding.js";

export interface EvidenceUniverse {
  runId: string;
  observationIds: ReadonlySet<string>;
  artifactIds: ReadonlySet<string>;
  timelineSeqs: ReadonlySet<number>;
  /** Artifact metadata keyed by artifactId. When present, artifacts must be registered. */
  artifacts?: ReadonlyMap<string, { relPath: string; registered: boolean }>;
  /** observationId -> artifactIds captured with that observation frame. */
  observationArtifacts?: ReadonlyMap<string, ReadonlySet<string>>;
  /** observationIds that actually appear in timeline observation.captured events. */
  timelineObservationIds?: ReadonlySet<string>;
  /** observationId -> screenshot relPaths (canonical/thumbnail) for that frame. */
  observationScreenshotRelPaths?: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface ValidationSummary {
  findings: Finding[];
  downgraded: number;
  rejected: number;
  notes: string[];
}

function isValidObservationRef(ref: string, universe: EvidenceUniverse): boolean {
  if (!ref.startsWith("obs_")) return false;
  if (!universe.observationIds.has(ref)) return false;
  if (universe.timelineObservationIds && !universe.timelineObservationIds.has(ref)) return false;
  return true;
}

/** Returns the observationIds this artifact is linked to via relation maps. */
function linkedObservationIds(artifactId: string, universe: EvidenceUniverse): Set<string> {
  const linked = new Set<string>();
  if (universe.observationArtifacts) {
    for (const [obsId, artifactIds] of universe.observationArtifacts) {
      if (artifactIds.has(artifactId)) linked.add(obsId);
    }
  }
  const relPath = universe.artifacts?.get(artifactId)?.relPath;
  if (relPath && universe.observationScreenshotRelPaths) {
    for (const [obsId, relPaths] of universe.observationScreenshotRelPaths) {
      if (relPaths.has(relPath)) linked.add(obsId);
    }
  }
  return linked;
}

function hasRelationInfo(universe: EvidenceUniverse): boolean {
  return universe.observationArtifacts !== undefined || universe.observationScreenshotRelPaths !== undefined;
}

function isValidEvidenceRef(
  ref: string,
  universe: EvidenceUniverse,
  citedObsIds: ReadonlySet<string>,
): boolean {
  if (ref.startsWith("obs_")) return isValidObservationRef(ref, universe);
  if (ref.startsWith("art_")) {
    if (!universe.artifactIds.has(ref)) return false;
    if (universe.artifacts) {
      const meta = universe.artifacts.get(ref);
      if (!meta || !meta.registered) return false;
    }
    if (hasRelationInfo(universe)) {
      const linked = linkedObservationIds(ref, universe);
      if (linked.size === 0) return false;
      if (citedObsIds.size > 0) {
        let linkedToCited = false;
        for (const obsId of citedObsIds) {
          if (linked.has(obsId)) {
            linkedToCited = true;
            break;
          }
        }
        if (!linkedToCited) return false;
      }
    }
    return true;
  }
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
    const citedObsIds = new Set<string>();
    for (const ref of f.evidenceIds) {
      if (isValidObservationRef(ref, universe)) citedObsIds.add(ref);
    }
    const validRefs = f.evidenceIds.filter((ref) => isValidEvidenceRef(ref, universe, citedObsIds));
    const invalidRefs = f.evidenceIds.filter((ref) => !isValidEvidenceRef(ref, universe, citedObsIds));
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
