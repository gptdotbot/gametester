import fs from "node:fs";
import path from "node:path";

export class PathSecurityError extends Error {
  readonly code = "forbidden";
  constructor(message: string) {
    super(message);
    this.name = "PathSecurityError";
  }
}

export const RUN_ID_PATTERN = /^run_[a-zA-Z0-9_-]{4,64}$/;
export const ARTIFACT_ID_PATTERN = /^art_[a-zA-Z0-9_-]{4,64}$/;
export const FINDING_ID_PATTERN = /^fnd_[a-zA-Z0-9_-]{4,64}$/;
export const BATCH_ID_PATTERN = /^bat_[a-zA-Z0-9_-]{4,64}$/;

export function assertValidRunId(runId: string): void {
  if (!RUN_ID_PATTERN.test(runId)) throw new PathSecurityError(`Invalid run id: ${runId}`);
}

export function assertValidArtifactId(artifactId: string): void {
  if (!ARTIFACT_ID_PATTERN.test(artifactId)) {
    throw new PathSecurityError(`Invalid artifact id: ${artifactId}`);
  }
}

/** Lexical containment check. Returns true only when candidate is inside root. */
export function isInsideRoot(root: string, candidate: string): boolean {
  const rootAbs = path.resolve(root);
  const candAbs = path.resolve(candidate);
  const rel = path.relative(rootAbs, candAbs);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

const ENCODED_TRAVERSAL_RE = /(?:%2e|%2f|%5c|%252e|%252f|%255c)/i;

/**
 * Resolve a relative path under root. Rejects absolute paths, drive letters,
 * UNC shares, NUL/control bytes, encoded separators/traversal, NTFS alternate
 * data streams (":"), backslash tricks and any lexical escape.
 */
export function safeJoin(root: string, relPath: string): string {
  if (typeof relPath !== "string" || relPath.length === 0) {
    throw new PathSecurityError("Empty relative path");
  }
  if (relPath.includes("\0")) throw new PathSecurityError("NUL byte in path");
  if (/[\u0000-\u001f\u007f]/.test(relPath)) {
    throw new PathSecurityError("Control character in path");
  }
  if (ENCODED_TRAVERSAL_RE.test(relPath)) {
    throw new PathSecurityError(`Encoded traversal or separator rejected: ${relPath}`);
  }
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.includes(":")) {
    throw new PathSecurityError(`Absolute path not allowed: ${relPath}`);
  }
  const rootAbs = path.resolve(root);
  const candidate = path.resolve(rootAbs, normalized);
  if (!isInsideRoot(rootAbs, candidate)) {
    throw new PathSecurityError(`Path escapes root: ${relPath}`);
  }
  return candidate;
}

/**
 * Resolve real paths (following symlinks) and verify containment inside root.
 * The candidate must exist.
 */
export function safeRealPath(root: string, relPath: string): string {
  const candidate = safeJoin(root, relPath);
  const rootReal = fs.realpathSync(root);
  let candidateReal: string;
  try {
    candidateReal = fs.realpathSync(candidate);
  } catch {
    throw new PathSecurityError(`Path does not exist: ${relPath}`);
  }
  if (!isInsideRoot(rootReal, candidateReal)) {
    throw new PathSecurityError(`Symlink escapes root: ${relPath}`);
  }
  return candidateReal;
}

export function safeRunFilePath(runDir: string, relPath: string): string {
  return safeRealPath(runDir, relPath);
}

export function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}
