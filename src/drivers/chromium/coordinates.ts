import type { Point } from "../../contracts/action.js";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CssPoint {
  x: number;
  y: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

export function viewportBox(viewport: { width: number; height: number }): Box {
  return {
    x: 0,
    y: 0,
    width: Math.max(0, viewport.width),
    height: Math.max(0, viewport.height),
  };
}

/**
 * Convert normalized [0,1] coordinates to CSS pixels inside the given box.
 * For a game embedded in an iframe pass the iframe's bounding box (CSS px,
 * relative to the main frame viewport). Inputs are clamped to [0,1]; a
 * zero-sized box collapses to its origin.
 */
export function normalizeToCss(point: Point, box: Box): CssPoint {
  if (box.width <= 0 || box.height <= 0) {
    return { x: box.x, y: box.y };
  }
  return {
    x: box.x + clamp01(point.x) * box.width,
    y: box.y + clamp01(point.y) * box.height,
  };
}

export function cssToNormalized(css: CssPoint, box: Box): Point {
  if (box.width <= 0 || box.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp01((css.x - box.x) / box.width),
    y: clamp01((css.y - box.y) / box.height),
  };
}

/** Clamp a CSS pixel point into the given box (no-op for zero-sized boxes). */
export function clampCssPoint(css: CssPoint, box: Box): CssPoint {
  if (box.width <= 0 || box.height <= 0) return { x: box.x, y: box.y };
  return {
    x: clamp(css.x, box.x, box.x + box.width),
    y: clamp(css.y, box.y, box.y + box.height),
  };
}

/**
 * CSS pixels -> physical image pixels (screenshot/canvas comparisons).
 * Input is always CSS px; deviceScaleFactor is the profile DPR. Never pass
 * device pixels to CDP input APIs.
 */
export function cssToDevicePixels(
  css: CssPoint,
  deviceScaleFactor: number,
  box?: Box,
): { x: number; y: number } {
  const dpr = Number.isFinite(deviceScaleFactor) && deviceScaleFactor > 0 ? deviceScaleFactor : 1;
  const p = box ? clampCssPoint(css, box) : css;
  return {
    x: Math.round(p.x * dpr),
    y: Math.round(p.y * dpr),
  };
}

/** Physical image pixels -> CSS pixels using DPR (inverse of cssToDevicePixels). */
export function devicePixelsToCss(
  px: { x: number; y: number },
  deviceScaleFactor: number,
): CssPoint {
  const dpr = Number.isFinite(deviceScaleFactor) && deviceScaleFactor > 0 ? deviceScaleFactor : 1;
  return { x: px.x / dpr, y: px.y / dpr };
}

/**
 * Iframe content box: the iframe element's viewport-relative bounding box
 * (CSS px). When the main viewport box is given, the iframe rect is clipped
 * so coordinates never land outside the visible main frame.
 */
export function iframeBox(iframeRect: Box, viewport?: Box): Box {
  const rect: Box = {
    x: iframeRect.x,
    y: iframeRect.y,
    width: Math.max(0, iframeRect.width),
    height: Math.max(0, iframeRect.height),
  };
  if (!viewport) return rect;
  const x1 = clamp(rect.x, viewport.x, viewport.x + viewport.width);
  const y1 = clamp(rect.y, viewport.y, viewport.y + viewport.height);
  const x2 = clamp(rect.x + rect.width, viewport.x, viewport.x + viewport.width);
  const y2 = clamp(rect.y + rect.height, viewport.y, viewport.y + viewport.height);
  return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
}

export function interpolate(from: CssPoint, to: CssPoint, t: number): CssPoint {
  const k = clamp01(t);
  return {
    x: from.x + (to.x - from.x) * k,
    y: from.y + (to.y - from.y) * k,
  };
}
