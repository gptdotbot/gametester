import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { safeJoin } from "../security/paths.js";
import { writeFileAtomic } from "../util/atomic-file.js";

export interface SavedImage {
  relPath: string;
  bytes: number;
  sha256: string;
}

export interface ModelFrame {
  /** Full CSS-pixel JPEG data URL derived from the same captured frame (never persisted). */
  dataUrl: string;
  width: number;
  height: number;
  scale: number;
  originalWidth: number;
  originalHeight: number;
  /** Normalized [0,1] coordinates map identically to CSS viewport coordinates. */
  coordinateSpace: "css-viewport";
}

export interface ScreenshotResult {
  observationId: string;
  visualHash: string;
  visualHashMasked: string;
  duplicate: boolean;
  dropped: boolean;
  thumb: SavedImage | null;
  full: SavedImage | null;
  /** Thumbnail relPath representing this frame (own thumb, or the last saved frame for duplicates). */
  canonicalRelPath: string | null;
  pixelSample: Uint8Array;
  imagePixels: { width: number; height: number };
  /** Present only when the caller requested a model-sized frame. */
  modelFrame: ModelFrame | null;
}

function grayFromPng(png: PNG): Uint8Array {
  const { width, height, data } = png;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const r = data[p] ?? 0;
    const g = data[p + 1] ?? 0;
    const b = data[p + 2] ?? 0;
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return gray;
}

/** Box-average downsample a grayscale image to target dimensions. */
export function downsampleGray(
  gray: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const y0 = Math.floor((y * srcH) / dstH);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * srcH) / dstH));
    for (let x = 0; x < dstW; x++) {
      const x0 = Math.floor((x * srcW) / dstW);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * srcW) / dstW));
      let sum = 0;
      let count = 0;
      for (let yy = y0; yy < y1 && yy < srcH; yy++) {
        const row = yy * srcW;
        for (let xx = x0; xx < x1 && xx < srcW; xx++) {
          sum += gray[row + xx]!;
          count++;
        }
      }
      out[y * dstW + x] = count > 0 ? Math.round(sum / count) : 0;
    }
  }
  return out;
}

/** 64-bit difference hash (dHash) encoded as 16 hex chars. */
export function computeMaskedDHash(gray: Uint8Array, width: number, height: number): string {
  // Exclude top 15% and bottom 10% bands (timers / animated HUD strips).
  const masked = new Uint8Array(gray);
  const topRows = Math.floor(height * 0.15);
  const bottomStart = Math.floor(height * 0.9);
  for (let y = 0; y < topRows; y++) masked.fill(0, y * width, (y + 1) * width);
  for (let y = bottomStart; y < height; y++) masked.fill(0, y * width, (y + 1) * width);
  return computeDHash(masked, width, height);
}

export function computeDHash(gray: Uint8Array, width: number, height: number): string {
  const small = downsampleGray(gray, width, height, 9, 8);
  let hi = 0;
  let lo = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const bit = small[y * 9 + x]! > small[y * 9 + x + 1]! ? 1 : 0;
      const idx = y * 8 + x;
      if (bit) {
        if (idx < 32) hi = (hi | (1 << (31 - idx))) >>> 0;
        else lo = (lo | (1 << (63 - idx))) >>> 0;
      }
    }
  }
  return hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
}

export function hammingDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return 64;
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}

/** 32x32 grayscale sample used for pixel-change postconditions. */
export function pixelSampleFromPng(png: PNG): Uint8Array {
  const gray = grayFromPng(png);
  return downsampleGray(gray, png.width, png.height, 32, 32);
}

interface ThumbnailPixels {
  data: Buffer;
  width: number;
  height: number;
}

function resizeThumbnail(png: PNG, maxWidth: number): ThumbnailPixels {
  const scale = Math.min(1, maxWidth / png.width);
  const tw = Math.max(1, Math.round(png.width * scale));
  const th = Math.max(1, Math.round(png.height * scale));
  const out = Buffer.alloc(tw * th * 4);
  for (let y = 0; y < th; y++) {
    const y0 = Math.floor((y * png.height) / th);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * png.height) / th));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor((x * png.width) / tw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * png.width) / tw));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let yy = y0; yy < y1 && yy < png.height; yy++) {
        for (let xx = x0; xx < x1 && xx < png.width; xx++) {
          const p = (yy * png.width + xx) * 4;
          r += png.data[p] ?? 0;
          g += png.data[p + 1] ?? 0;
          b += png.data[p + 2] ?? 0;
          count++;
        }
      }
      const o = (y * tw + x) * 4;
      out[o] = count ? Math.round(r / count) : 0;
      out[o + 1] = count ? Math.round(g / count) : 0;
      out[o + 2] = count ? Math.round(b / count) : 0;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: tw, height: th };
}

/** Downscale RGBA PNG to JPEG (the model frame and legacy evidence fallback). */
export function encodeThumbnail(
  png: PNG,
  maxWidth = 540,
  quality = 52,
): { buffer: Buffer; width: number; height: number } {
  const pixels = resizeThumbnail(png, maxWidth);
  const encoded = jpeg.encode(pixels, quality);
  return { buffer: Buffer.from(encoded.data), width: pixels.width, height: pixels.height };
}

export interface EvidenceThumbnail {
  buffer: Buffer;
  width: number;
  height: number;
  extension: "webp" | "jpg";
}

const require = createRequire(import.meta.url);
let webpTransformer: typeof import("@napi-rs/image").Transformer | null | undefined;

function getWebpTransformer(): typeof import("@napi-rs/image").Transformer {
  // Load the optional native binary lazily; an unavailable platform build
  // must not stop the runner or replace the model's existing JPEG encoder.
  if (webpTransformer === undefined) {
    try {
      webpTransformer = (require("@napi-rs/image") as typeof import("@napi-rs/image")).Transformer;
    } catch {
      webpTransformer = null;
    }
  }
  if (!webpTransformer) throw new Error("WebP codec unavailable");
  return webpTransformer;
}

/**
 * Full CSS-pixel model image. Use the native encoder when available and fall
 * back to jpeg-js without changing dimensions or sending a large PNG.
 */
export function encodeModelFrame(png: PNG, quality = 85, maxWidth = png.width): { buffer: Buffer; width: number; height: number } {
  const pixels = maxWidth < png.width ? resizeThumbnail(png, maxWidth) : {
    data: png.data, width: png.width, height: png.height,
  };
  let buffer: Buffer;
  try {
    buffer = getWebpTransformer().fromRgbaPixels(pixels.data, pixels.width, pixels.height).jpegSync(quality);
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error("Invalid JPEG output");
  } catch {
    buffer = Buffer.from(jpeg.encode(pixels, quality).data);
  }
  return { buffer, width: pixels.width, height: pixels.height };
}

export function pngToModelJpeg(pngBuffer: Buffer, quality = 85): Buffer | null {
  try {
    // Bound native and portable decoder allocation before reading the image.
    if (pngBuffer.length < 24 || pngBuffer.toString("hex", 0, 8) !== "89504e470d0a1a0a") return null;
    const width = pngBuffer.readUInt32BE(16), height = pngBuffer.readUInt32BE(20);
    if (width < 1 || height < 1 || width > 4096 || height > 4096) return null;
    return encodeModelFrame(PNG.sync.read(pngBuffer), quality).buffer;
  } catch {
    return null;
  }
}

function encodeWebp(pixels: ThumbnailPixels): Buffer {
  return getWebpTransformer().fromRgbaPixels(pixels.data, pixels.width, pixels.height).webpSync(65);
}

function isWebp(buffer: Buffer): boolean {
  return buffer.byteLength >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP" && buffer.readUInt32LE(4) + 8 === buffer.byteLength;
}

/** Only for a missing ephemeral model frame: convert historical/current disk WebP to JPEG. */
export function evidenceWebpToJpeg(buffer: Buffer): Buffer | null {
  if (!isWebp(buffer)) return null;
  try {
    const Transformer = getWebpTransformer();
    const image = new Transformer(buffer);
    const { width, height } = image.metadataSync();
    // Historical CDP thumbnails could be full-viewport sized. Bound the
    // decoded dimensions to the existing screenshot/profile maximum.
    if (width < 1 || height < 1 || width > 4096 || height > 4096) return null;
    return image.jpegSync(68);
  } catch {
    return null;
  }
}

/** Save the same 540px RGBA thumbnail as WebP; degrade to the historic JPEG. */
export function encodeEvidenceThumbnail(
  png: PNG,
  encode: (pixels: ThumbnailPixels) => Buffer = encodeWebp,
): EvidenceThumbnail {
  const pixels = resizeThumbnail(png, 540);
  const { width, height } = pixels;
  try {
    const buffer = encode(pixels);
    if (!isWebp(buffer)) throw new Error("Invalid WebP output");
    return { buffer, width, height, extension: "webp" };
  } catch {
    return { buffer: Buffer.from(jpeg.encode(pixels, 52).data), width, height, extension: "jpg" };
  }
}

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/**
 * Screenshot persistence with perceptual dedup and disk quota. Never deletes
 * previously saved evidence; drops new images once the quota is exhausted.
 */
export class ScreenshotManager {
  totalBytes = 0;
  droppedCount = 0;
  savedCount = 0;
  private lastHash: string | null = null;
  private lastSavedRelPath: string | null = null;
  private readonly artifactsDir: string;

  constructor(
    private readonly runDir: string,
    private readonly quotaBytes: number,
    private readonly dedupThreshold = 2,
    private readonly thumbnailEncoder: (png: PNG) => EvidenceThumbnail = encodeEvidenceThumbnail,
  ) {
    this.artifactsDir = path.join(runDir, "artifacts");
    fs.mkdirSync(this.artifactsDir, { recursive: true });
  }

  savePng(
    pngBuffer: Buffer,
    opts: {
      observationId: string;
      seq: number;
      critical?: boolean;
      /** Encode a full-resolution model JPEG from the same decoded frame. */
      includeModelFrame?: boolean;
      modelFrameMaxWidth?: number;
      modelFrameQuality?: number;
    },
  ): ScreenshotResult {
    const png = PNG.sync.read(pngBuffer);
    const gray = grayFromPng(png);
    const visualHash = computeDHash(gray, png.width, png.height);
    const visualHashMasked = computeMaskedDHash(gray, png.width, png.height);
    const pixelSample = downsampleGray(gray, png.width, png.height, 32, 32);
    const imagePixels = { width: png.width, height: png.height };
    const critical = opts.critical === true;
    // Model frame is derived from the SAME captured PNG that is hashed/archived,
    // even when disk dedup or quota drops the archived thumbnail. This keeps
    // the model's current visual input intact without a second browser capture.
    const modelFrame: ModelFrame | null = opts.includeModelFrame
      ? (() => {
          const frame = encodeModelFrame(png, opts.modelFrameQuality ?? 85, opts.modelFrameMaxWidth ?? png.width);
          return {
            dataUrl: `data:image/jpeg;base64,${frame.buffer.toString("base64")}`,
            width: frame.width,
            height: frame.height,
            scale: frame.width / png.width,
            originalWidth: png.width,
            originalHeight: png.height,
            coordinateSpace: "css-viewport" as const,
          };
        })()
      : null;

    const duplicate =
      !critical && this.lastHash !== null && hammingDistance(this.lastHash, visualHash) <= this.dedupThreshold;
    this.lastHash = visualHash;
    if (duplicate) {
      return {
        observationId: opts.observationId,
        visualHash,
        visualHashMasked,
        duplicate: true,
        dropped: false,
        thumb: null,
        full: null,
        canonicalRelPath: this.lastSavedRelPath,
        pixelSample,
        imagePixels,
        modelFrame,
      };
    }

    const base = `obs_${String(opts.seq).padStart(6, "0")}`;
    const encodedThumb = this.thumbnailEncoder(png);
    const thumbBuf = encodedThumb.buffer;
    const thumbRel = `artifacts/${base}_thumb.${encodedThumb.extension}`;
    const fullRel = `artifacts/${base}_full.png`;
    const fullBytes = critical ? pngBuffer.byteLength : 0;
    const needed = thumbBuf.byteLength + fullBytes;

    if (this.totalBytes + needed > this.quotaBytes) {
      this.droppedCount++;
      return {
        observationId: opts.observationId,
        visualHash,
        visualHashMasked,
        duplicate: false,
        dropped: true,
        thumb: null,
        full: null,
        canonicalRelPath: null,
        pixelSample,
        imagePixels,
        modelFrame,
      };
    }

    const thumbPath = safeJoin(this.runDir, thumbRel);
    writeFileAtomic(thumbPath, thumbBuf);
    const savedThumb: SavedImage = {
      relPath: thumbRel,
      bytes: thumbBuf.byteLength,
      sha256: sha256(thumbBuf),
    };
    this.totalBytes += savedThumb.bytes;

    let savedFull: SavedImage | null = null;
    if (critical) {
      const fullPath = safeJoin(this.runDir, fullRel);
      writeFileAtomic(fullPath, pngBuffer);
      savedFull = { relPath: fullRel, bytes: pngBuffer.byteLength, sha256: sha256(pngBuffer) };
      this.totalBytes += savedFull.bytes;
    }
    this.savedCount++;
    this.lastSavedRelPath = thumbRel;

    return {
      observationId: opts.observationId,
      visualHash,
      visualHashMasked,
      duplicate: false,
      dropped: false,
      thumb: savedThumb,
      full: savedFull,
      canonicalRelPath: thumbRel,
      pixelSample,
      imagePixels,
      modelFrame,
    };
  }
}
