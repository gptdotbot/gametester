import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isTerminalState } from "../src/contracts/run.js";
import { PlaytestService } from "../src/runner/service.js";
import { startWorker } from "../src/runner/worker.js";

function arg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  return fallback;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const durationMs = Math.max(1000, Number(arg("--duration-ms", "120000")) || 120000);
const scenarioId = arg("--scenario", "dom-menu-smoke");
const maxRuns = Number(arg("--max-runs", "0")) || 0;
const maxRssMbLimit = Number(arg("--max-rss-mb", "512")) || 512;
const keepData = process.argv.includes("--keep");
const sampleManifest = path.resolve("fixtures", "sample-manifest.yaml");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gqa-soak-"));
const service = new PlaytestService({ dataDir });
service.registerProject(sampleManifest);
const loaded = service.loadProject("fixtures");
const scenario = loaded.parsed.scenarios.get(scenarioId);
if (!scenario) {
  process.stderr.write(`unknown scenario: ${scenarioId}\n`);
  process.exit(2);
}
const preset = loaded.parsed.presets.get(scenario.preset);
const artifactLimit = (preset?.maxArtifactBytes ?? 25_000_000) + 2_000_000;

const worker = startWorker({
  dataDir,
  pollMs: 50,
  leaseTtlMs: 5000,
  log: () => {},
});

let maxRss = 0;
let maxHeap = 0;
function sampleMemory(): void {
  const m = process.memoryUsage();
  maxRss = Math.max(maxRss, m.rss);
  maxHeap = Math.max(maxHeap, m.heapUsed);
}

let runs = 0;
let failures = 0;
let allTerminal = true;
let maxArtifactBytesPerRun = 0;
let totalArtifactBytes = 0;
let maxActions = 0;
const startedAt = Date.now();

try {
  for (;;) {
    if (maxRuns > 0 && runs >= maxRuns) break;
    if (runs > 0 && Date.now() - startedAt >= durationMs) break;
    const queued = service.startRun({ projectId: "fixtures", scenarioId });
    const runId = queued.run.runId;
    const deadline = Date.now() + 90000;
    let run = service.getRun(runId);
    while (!isTerminalState(run.state) && Date.now() < deadline) {
      await sleep(100);
      run = service.getRun(runId);
      sampleMemory();
    }
    runs++;
    if (!isTerminalState(run.state)) {
      allTerminal = false;
      failures++;
    }
    if (run.state !== "completed" || run.verdict !== "passed") failures++;
    maxArtifactBytesPerRun = Math.max(maxArtifactBytesPerRun, run.artifactBytes);
    totalArtifactBytes += run.artifactBytes;
    maxActions = Math.max(maxActions, run.actionsCount);
    sampleMemory();
    if (maxRuns === 0 && Date.now() - startedAt >= durationMs) break;
  }
} finally {
  await worker.stop();
  service.close();
  if (!keepData) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

const maxRssMb = Math.round((maxRss / (1024 * 1024)) * 100) / 100;
const maxHeapMb = Math.round((maxHeap / (1024 * 1024)) * 100) / 100;
const summary = {
  scenario: scenarioId,
  durationMs: Date.now() - startedAt,
  runs,
  failures,
  allTerminal,
  maxRssMb,
  maxHeapMb,
  rssWithinLimit: maxRssMb <= maxRssMbLimit,
  maxArtifactBytesPerRun,
  artifactLimit,
  artifactWithinLimit: maxArtifactBytesPerRun <= artifactLimit,
  totalArtifactBytes,
  maxActions,
  dataDir: keepData ? dataDir : null,
};
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
const ok =
  failures === 0 &&
  allTerminal &&
  summary.rssWithinLimit &&
  summary.artifactWithinLimit &&
  runs > 0;
if (!ok) process.exitCode = 1;
