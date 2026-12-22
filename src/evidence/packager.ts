import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ZipArchive } from "archiver";
import { isAllowedDeliveryRelPath } from "../security/policy.js";
import { safeJoin } from "../security/paths.js";
import { writeFileAtomic } from "../util/atomic-file.js";

export interface PackageResult {
  zipPath: string;
  bytes: number;
  sha256: string;
  entries: string[];
  checksums: string;
}

function walkArtifacts(runDir: string, relDir: string, out: string[]): void {
  const absDir = path.join(runDir, relDir);
  if (!fs.existsSync(absDir)) return;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walkArtifacts(runDir, rel, out);
    else if (entry.isFile()) out.push(rel);
  }
}

/** Allowlisted deliverable files inside a run directory. */
export function listDeliverableFiles(runDir: string): string[] {
  const rootCandidates = [
    "report.md",
    "findings.json",
    "manifest.json",
    "metrics.json",
    "timeline.jsonl.gz",
    "timeline.jsonl",
  ];
  const files: string[] = [];
  for (const rel of rootCandidates) {
    const abs = path.join(runDir, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) files.push(rel);
  }
  walkArtifacts(runDir, "artifacts", files);
  return files
    .filter((rel) => isAllowedDeliveryRelPath(rel))
    .filter((rel) => !rel.includes("storageState"))
    .sort();
}

function sha256File(absPath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(absPath)).digest("hex");
}

/**
 * Build the delivery ZIP atomically (temp file -> rename) with checksums.sha256
 * and an allowlist that excludes storageState, secrets, databases and raw logs.
 */
export async function packageRun(runDir: string, outputPath: string): Promise<PackageResult> {
  const files = listDeliverableFiles(runDir);
  const checksumLines = files.map((rel) => `${sha256File(safeJoin(runDir, rel))}  ${rel}`);
  const checksums = `${checksumLines.join("\n")}\n`;
  writeFileAtomic(path.join(runDir, "checksums.sha256"), checksums);
  const entries = [...files, "checksums.sha256"];

  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  const tmpPath = `${outputPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;

  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const output = fs.createWriteStream(tmpPath);
  const archive = new ZipArchive({ zlib: { level: 9 } });
  output.on("close", () => resolve());
  output.on("error", (err) => reject(err));
  archive.on("warning", (err) => {
    if (err.code !== "ENOENT") reject(err);
  });
  archive.on("error", (err) => reject(err));
  archive.pipe(output);

  for (const rel of entries) {
    if (!isAllowedDeliveryRelPath(rel) && rel !== "checksums.sha256") {
      reject(new Error(`Refusing to package disallowed path: ${rel}`));
      break;
    }
    if (rel.includes("..") || rel.includes("storageState")) {
      reject(new Error(`Refusing to package unsafe path: ${rel}`));
      break;
    }
    archive.file(safeJoin(runDir, rel), { name: rel });
  }
  await archive.finalize();
  await promise;

  fs.renameSync(tmpPath, outputPath);
  const zipBuf = fs.readFileSync(outputPath);
  return {
    zipPath: outputPath,
    bytes: zipBuf.byteLength,
    sha256: crypto.createHash("sha256").update(zipBuf).digest("hex"),
    entries,
    checksums,
  };
}
