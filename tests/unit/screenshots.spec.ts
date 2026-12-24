import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { Transformer } from "@napi-rs/image";
import { afterEach, describe, expect, it } from "vitest";
import {
  ScreenshotManager,
  computeDHash,
  downsampleGray,
  encodeThumbnail,
  encodeModelFrame,
  encodeEvidenceThumbnail,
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
    const first = mgr.savePng(png, { observationId: "obs_000001", seq: 1, includeModelFrame: true });
    const second = mgr.savePng(png, { observationId: "obs_000002", seq: 2, includeModelFrame: true });
    expect(first.duplicate).toBe(false);
    expect(first.thumb?.relPath).toBe("artifacts/obs_000001_thumb.webp");
    expect(second.duplicate).toBe(true);
    expect(second.thumb).toBeNull();
    expect(mgr.savedCount).toBe(1);
    const bytes = fs.readFileSync(path.join(dir, first.thumb!.relPath));
    expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
    expect(bytes.toString("ascii", 8, 12)).toBe("WEBP");
    expect(first.thumb!.bytes).toBe(bytes.byteLength);
    expect(first.thumb!.sha256).toBe(crypto.createHash("sha256").update(bytes).digest("hex"));
    expect(second.canonicalRelPath).toBe(first.thumb!.relPath);
    expect(second.modelFrame).toEqual(first.modelFrame);
    expect(first.modelFrame?.dataUrl).toBe("data:image/jpeg;base64," +
      encodeModelFrame(PNG.sync.read(png)).buffer.toString("base64"));
    expect(first.modelFrame?.scale).toBe(1);
    expect(first.modelFrame?.coordinateSpace).toBe("css-viewport");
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
    const full = fs.readFileSync(path.join(dir, critical.full!.relPath));
    expect(full).toEqual(png);
    expect(critical.full?.sha256).toBe(crypto.createHash("sha256").update(png).digest("hex"));
    expect(critical.thumb?.relPath).toMatch(/_thumb\.webp$/);
  });

  it("drops new screenshots once the disk quota is exhausted and counts drops", () => {
    const dir = tempDir("gqa-shots-");
    dirs.push(dir);
    const mgr = new ScreenshotManager(dir, 16);
    const png = makePng(400, 400, (x, y) => [(x * 3) % 256, (y * 5) % 256, 90]);
    const r1 = mgr.savePng(png, { observationId: "obs_000001", seq: 1, includeModelFrame: true });
    expect(r1.dropped).toBe(true);
    expect(mgr.droppedCount).toBe(1);
    expect(mgr.totalBytes).toBe(0);
    expect(r1.modelFrame?.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(fs.existsSync(path.join(dir, "artifacts"))).toBe(true);
    expect(fs.readdirSync(path.join(dir, "artifacts"))).toHaveLength(0);
  });
});

describe("evidence WebP codec", () => {
  it("uses actual WebP bytes for quota and never partially writes a critical frame", () => {
    const dir = tempDir("gqa-webp-quota-");
    dirs.push(dir);
    const png = makePng(90, 70, (x, y) => [x * 2, y * 2, 120]);
    const quota = encodeEvidenceThumbnail(PNG.sync.read(png)).buffer.length;
    const mgr = new ScreenshotManager(dir, quota);
    const first = mgr.savePng(png, { observationId: "obs_000001", seq: 1 });
    const critical = mgr.savePng(png, { observationId: "obs_000002", seq: 2, critical: true });
    expect(first.thumb!.bytes).toBe(quota);
    expect(mgr.totalBytes).toBe(quota);
    expect(critical).toMatchObject({ dropped: true, thumb: null, full: null });
    expect(fs.readdirSync(path.join(dir, "artifacts"))).toEqual(["obs_000001_thumb.webp"]);
  });
  it("encodes a real WebP at the legacy dimensions without changing the JPEG model frame", () => {
    const frame = PNG.sync.read(makePng(1440, 900, (x, y) => [x % 256, y % 256, 100]));
    const webp = encodeEvidenceThumbnail(frame);
    const metadata = new Transformer(webp.buffer).metadataSync();
    expect(webp.extension).toBe("webp");
    expect([webp.width, webp.height]).toEqual([540, 338]);
    expect([metadata.width, metadata.height]).toEqual([540, 338]);
  });

  it.each(["throws", "invalid output"])("writes a real JPEG fallback when WebP %s", (failure) => {
    const dir = tempDir("gqa-webp-fallback-");
    dirs.push(dir);
    const png = makePng(90, 70, (x, y) => [x, y, 120]);
    const mgr = new ScreenshotManager(dir, 100_000, 2, (frame) =>
      encodeEvidenceThumbnail(frame, () => {
        if (failure === "throws") throw new Error("encoder unavailable");
        return Buffer.from("not WebP");
      }),
    );
    const saved = mgr.savePng(png, { observationId: "obs_000001", seq: 1, critical: true, includeModelFrame: true });
    expect(saved.thumb?.relPath).toBe("artifacts/obs_000001_thumb.jpg");
    const bytes = fs.readFileSync(path.join(dir, saved.thumb!.relPath));
    expect(bytes).toEqual(encodeThumbnail(PNG.sync.read(png)).buffer);
    expect(bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(saved.modelFrame?.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(fs.readFileSync(path.join(dir, saved.full!.relPath))).toEqual(png);
    expect(mgr.totalBytes).toBe(bytes.length + png.length);
  });
});
