import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it } from "vitest";
import {
  ScreenshotManager,
  computeDHash,
  downsampleGray,
  encodeThumbnail,
  hammingDistance,
} from "../../src/evidence/screenshots.js";
import { removeDir, tempDir } from "../helpers.js";

function makePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const i = (y * width + x) * 4;
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

describe("perceptual hashing", () => {
  it("gives identical hashes for identical frames and different hashes for different layouts", () => {
    const a = makePng(64, 64, (x) => (x < 32 ? [230, 230, 230] : [20, 20, 20]));
    const b = makePng(64, 64, (x) => (x < 32 ? [230, 230, 230] : [20, 20, 20]));
    const c = makePng(64, 64, (x) => (x < 20 ? [230, 230, 230] : [20, 20, 20]));
    const gray = (buf: Buffer) => {
      const png = PNG.sync.read(buf);
      const g = new Uint8Array(png.width * png.height);
      for (let i = 0; i < g.length; i++) g[i] = png.data[i * 4]!;
      return g;
    };
    const ha = computeDHash(gray(a), 64, 64);
    const hb = computeDHash(gray(b), 64, 64);
    const hc = computeDHash(gray(c), 64, 64);
    expect(ha).toBe(hb);
    expect(hammingDistance(ha, hb)).toBe(0);
    expect(ha).not.toBe(hc);
    expect(hammingDistance(ha, hc)).toBeGreaterThan(0);
  });

  it("downsamples deterministically", () => {
    const gray = new Uint8Array([0, 255, 0, 255]);
    expect(Array.from(downsampleGray(gray, 2, 2, 1, 1))).toEqual([128]);
  });
});

describe("thumbnail encoding", () => {
  it("caps thumbnail width at 640 and preserves aspect ratio", () => {
    const buf = makePng(1440, 900, (x) => [x % 256, 100, 50]);
    const png = PNG.sync.read(buf);
    const thumb = encodeThumbnail(png, 640, 60);
    expect(thumb.width).toBe(640);
    expect(thumb.height).toBe(400);
    expect(thumb.buffer.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });
});

describe("ScreenshotManager", () => {
  it("dedups perceptually identical non-critical frames", () => {
    const dir = tempDir("gqa-shots-");
    dirs.push(dir);
    const mgr = new ScreenshotManager(dir, 10_000_000);
    const png = makePng(80, 80, (x) => (x < 40 ? [10, 10, 10] : [240, 240, 240]));
    const first = mgr.savePng(png, { observationId: "obs_000001", seq: 1 });
    const second = mgr.savePng(png, { observationId: "obs_000002", seq: 2 });
    expect(first.duplicate).toBe(false);
    expect(first.thumb?.relPath).toBe("artifacts/obs_000001_thumb.jpg");
    expect(second.duplicate).toBe(true);
    expect(second.thumb).toBeNull();
    expect(mgr.savedCount).toBe(1);
    expect(fs.existsSync(path.join(dir, first.thumb!.relPath))).toBe(true);
  });

  it("forces full PNG storage for critical observations", () => {
    const dir = tempDir("gqa-shots-");
    dirs.push(dir);
    const mgr = new ScreenshotManager(dir, 10_000_000);
    const png = makePng(80, 80, () => [120, 120, 120]);
    mgr.savePng(png, { observationId: "obs_000001", seq: 1 });
    const critical = mgr.savePng(png, { observationId: "obs_000002", seq: 2, critical: true });
    expect(critical.duplicate).toBe(false);
    expect(critical.full?.relPath).toBe("artifacts/obs_000002_full.png");
    expect(fs.existsSync(path.join(dir, critical.full!.relPath))).toBe(true);
  });

  it("drops new screenshots once the disk quota is exhausted and counts drops", () => {
    const dir = tempDir("gqa-shots-");
    dirs.push(dir);
    const mgr = new ScreenshotManager(dir, 1024);
    const png = makePng(400, 400, (x, y) => [(x * 3) % 256, (y * 5) % 256, 90]);
    const r1 = mgr.savePng(png, { observationId: "obs_000001", seq: 1 });
    expect(r1.dropped).toBe(true);
    expect(mgr.droppedCount).toBe(1);
    expect(mgr.totalBytes).toBe(0);
    expect(fs.existsSync(path.join(dir, "artifacts"))).toBe(true);
    expect(fs.readdirSync(path.join(dir, "artifacts"))).toHaveLength(0);
  });
});
