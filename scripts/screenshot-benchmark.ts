import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { encodeEvidenceThumbnail, encodeThumbnail } from "../src/evidence/screenshots.js";
import { BUILTIN_PROFILES } from "../src/contracts/manifest.js";
import { ChromiumDriver } from "../src/drivers/chromium/chromium-driver.js";
import { resolveTarget } from "../src/target/resolver.js";

const samples = [
  { fixture: "dom-menu-game", profileId: "desktop" },
  { fixture: "canvas-drag-puzzle", profileId: "desktop" },
  { fixture: "canvas-drag-puzzle", profileId: "mobile-portrait" },
] as const;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.ceil((sorted.length - 1) / 2)]!) / 2;
}

const results = [];
for (const sample of samples) {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "gqa-shot-bench-"));
  const target = await resolveTarget({
    id: "benchmark",
    type: "static-dir",
    dir: path.resolve("fixtures", sample.fixture),
    entry: "index.html",
  }, { baseDir: process.cwd() });
  const profile = BUILTIN_PROFILES.find(item => item.id === sample.profileId)!;
  const driver = new ChromiumDriver({
    runId: "shot-bench", profile, target, runDir, quotaBytes: 100_000_000, captureModelFrame: true,
  });
  try {
    await driver.start();
    const observations = [];
    const framePaths: string[] = [];
    // Force non-deduplicated saves and full PNGs in both revisions so the
    // measured cost includes identical evidence persistence responsibilities.
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      const observation = await driver.observe({ critical: true });
      const totalMs = performance.now() - start;
      const timing = driver.getLatestObserveTiming()!;
      const thumbnail = observation.screenshotRelPath!;
      const bytes = fs.statSync(path.join(runDir, thumbnail)).size;
      observations.push({ ...timing, totalMs, bytes, extension: path.extname(thumbnail) });
      if (i > 0) framePaths.push(path.join(runDir, observation.fullPngRelPath!));
    }
    const warm = observations.slice(1);
    // Direct, paired measurement on each exact same captured PNG. Neither
    // codec receives a separate browser screenshot. Alternate order to avoid
    // systematically favoring warm caches for either format.
    const paired = framePaths.map((filename, index) => {
      const png = PNG.sync.read(fs.readFileSync(filename));
      const measure = <T extends { buffer: Buffer }>(encode: () => T) => {
        const started = performance.now();
        const image = encode();
        return { image, ms: performance.now() - started };
      };
      const jpeg = () => measure(() => encodeThumbnail(png));
      const webp = () => measure(() => encodeEvidenceThumbnail(png));
      const [legacy, evidence] = index % 2 ? (() => {
        const w = webp();
        return [jpeg(), w] as const;
      })() : [jpeg(), webp()] as const;
      if (evidence.image.extension !== "webp") throw new Error("Benchmark cannot compare WebP: encoder selected JPEG fallback");
      return {
        jpegBytes: legacy.image.buffer.byteLength, webpBytes: evidence.image.buffer.byteLength,
        jpegEncodeMs: legacy.ms, webpEncodeMs: evidence.ms,
      };
    });
    results.push({
      ...sample,
      firstObservation: observations[0],
      warmObservations: warm.length,
      medianCaptureMs: median(warm.map(o => o.captureMs)),
      medianEncodeAndSaveMs: median(warm.map(o => o.encodeMs)),
      medianObservationMs: median(warm.map(o => o.totalMs)),
      medianThumbnailBytes: median(warm.map(o => o.bytes)),
      extension: warm[0]!.extension,
      sameFrame: {
        count: paired.length,
        medianJpegBytes: median(paired.map(o => o.jpegBytes)),
        medianWebpBytes: median(paired.map(o => o.webpBytes)),
        medianJpegEncodeMs: median(paired.map(o => o.jpegEncodeMs)),
        medianWebpEncodeMs: median(paired.map(o => o.webpEncodeMs)),
      },
    });
  } finally {
    await driver.close();
    await target.close();
    fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
process.stdout.write(JSON.stringify({ node: process.version, platform: process.platform, results }, null, 2) + "\n");
