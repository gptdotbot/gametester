import { describe, expect, it } from "vitest";
import {
  clampCssPoint,
  cssToDevicePixels,
  cssToNormalized,
  devicePixelsToCss,
  iframeBox,
  interpolate,
  normalizeToCss,
  viewportBox,
} from "../../src/drivers/chromium/coordinates.js";

describe("coordinate transforms", () => {
  it("maps normalized points into the viewport CSS box", () => {
    const box = viewportBox({ width: 1440, height: 900 });
    expect(normalizeToCss({ x: 0.5, y: 0.25 }, box)).toEqual({ x: 720, y: 225 });
    expect(normalizeToCss({ x: 0, y: 1 }, box)).toEqual({ x: 0, y: 900 });
  });

  it("supports iframe bounding-box offsets", () => {
    const box = iframeBox({ x: 100, y: 50, width: 800, height: 600 });
    expect(normalizeToCss({ x: 0.5, y: 0.5 }, box)).toEqual({ x: 500, y: 350 });
    expect(normalizeToCss({ x: 0, y: 0 }, box)).toEqual({ x: 100, y: 50 });
  });

  it("clips an iframe rect to the main viewport box", () => {
    const viewport = viewportBox({ width: 1000, height: 800 });
    const clipped = iframeBox({ x: -50, y: 700, width: 400, height: 300 }, viewport);
    expect(clipped).toEqual({ x: 0, y: 700, width: 350, height: 100 });
    // iframe completely off-screen collapses to a zero-sized box
    const offscreen = iframeBox({ x: 1200, y: 10, width: 200, height: 200 }, viewport);
    expect(offscreen.width).toBe(0);
    expect(normalizeToCss({ x: 0.5, y: 0.5 }, offscreen)).toEqual({ x: 1000, y: 10 });
  });

  it("round-trips CSS points back to normalized coordinates", () => {
    const box = { x: 40, y: 20, width: 400, height: 300 };
    const css = normalizeToCss({ x: 0.3, y: 0.7 }, box);
    const norm = cssToNormalized(css, box);
    expect(norm.x).toBeCloseTo(0.3, 6);
    expect(norm.y).toBeCloseTo(0.7, 6);
  });

  it("clamps out-of-range normalized inputs and CSS points", () => {
    const box = viewportBox({ width: 100, height: 100 });
    expect(normalizeToCss({ x: -1, y: 2 }, box)).toEqual({ x: 0, y: 100 });
    expect(normalizeToCss({ x: Number.NaN, y: 0.5 }, box)).toEqual({ x: 0, y: 50 });
    expect(clampCssPoint({ x: -20, y: 150 }, box)).toEqual({ x: 0, y: 100 });
    expect(cssToNormalized({ x: -50, y: 500 }, box)).toEqual({ x: 0, y: 1 });
  });

  it("collapses zero-sized boxes to their origin", () => {
    const box = { x: 12, y: 34, width: 0, height: 0 };
    expect(normalizeToCss({ x: 0.5, y: 0.5 }, box)).toEqual({ x: 12, y: 34 });
    expect(cssToNormalized({ x: 50, y: 50 }, box)).toEqual({ x: 0, y: 0 });
    expect(clampCssPoint({ x: 50, y: 50 }, box)).toEqual({ x: 12, y: 34 });
  });

  it("separates CSS pixels from device pixels using DPR", () => {
    expect(cssToDevicePixels({ x: 100, y: 50 }, 3)).toEqual({ x: 300, y: 150 });
    expect(cssToDevicePixels({ x: 10.4, y: 10.6 }, 2)).toEqual({ x: 21, y: 21 });
    expect(cssToDevicePixels({ x: 10, y: 10 }, 0)).toEqual({ x: 10, y: 10 });
  });

  it("maps mobile viewport CSS -> DPR screenshot pixels and clamps to the box", () => {
    const viewport = viewportBox({ width: 390, height: 844 });
    const dpr = 2;
    const css = normalizeToCss({ x: 0.5, y: 0.5 }, viewport);
    expect(css).toEqual({ x: 195, y: 422 });
    expect(cssToDevicePixels(css, dpr)).toEqual({ x: 390, y: 844 });
    // Screenshot is 780x1688 device pixels; out-of-viewport CSS clamps first.
    expect(cssToDevicePixels({ x: 500, y: -10 }, dpr, viewport)).toEqual({ x: 780, y: 0 });
    expect(devicePixelsToCss({ x: 390, y: 844 }, dpr)).toEqual({ x: 195, y: 422 });
  });

  it("applies iframe offset before DPR conversion", () => {
    const viewport = viewportBox({ width: 1440, height: 900 });
    const box = iframeBox({ x: 100, y: 50, width: 800, height: 600 }, viewport);
    const css = normalizeToCss({ x: 0.25, y: 0.5 }, box);
    expect(css).toEqual({ x: 300, y: 350 });
    expect(cssToDevicePixels(css, 2, viewport)).toEqual({ x: 600, y: 700 });
  });

  it("interpolates linearly between two points and clamps t", () => {
    const mid = interpolate({ x: 0, y: 100 }, { x: 200, y: 0 }, 0.5);
    expect(mid).toEqual({ x: 100, y: 50 });
    expect(interpolate({ x: 0, y: 0 }, { x: 100, y: 100 }, 2)).toEqual({ x: 100, y: 100 });
  });
});
