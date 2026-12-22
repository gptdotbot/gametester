import type { CDPSession, Page } from "playwright";
import type { CssPoint } from "./coordinates.js";
import { interpolate } from "./coordinates.js";
import { sleep, throwIfAborted } from "./input-desktop.js";

interface TouchPoint {
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
  force: number;
  id: number;
}

type TouchEventType = "touchStart" | "touchMove" | "touchEnd" | "touchCancel";

/**
 * Chromium CDP touch input. Tap uses page.touchscreen; drag uses
 * Input.dispatchTouchEvent with interpolated moves and touchCancel on abort.
 */
export class TouchCdpInput {
  private activeTouchId: number | null = null;

  constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
  ) {}

  private touchPoint(at: CssPoint, id: number): TouchPoint {
    return { x: at.x, y: at.y, radiusX: 2, radiusY: 2, force: 1, id };
  }

  private async dispatch(type: TouchEventType, touchPoints: TouchPoint[]): Promise<void> {
    await this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  }

  async tap(at: CssPoint, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    // page.touchscreen.tap dispatches touchStart + touchEnd through CDP.
    try {
      await this.page.touchscreen.tap(at.x, at.y);
    } catch (err) {
      // A failed tap must never leave a pressed touch point behind.
      await this.dispatch("touchCancel", []).catch(() => {});
      throw err;
    }
  }

  async drag(from: CssPoint, to: CssPoint, durationMs: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    const id = 1;
    this.activeTouchId = id;
    const steps = Math.max(4, Math.min(90, Math.round(durationMs / 16)));
    const stepMs = durationMs / steps;
    let ended = false;
    try {
      await this.dispatch("touchStart", [this.touchPoint(from, id)]);
      for (let i = 1; i <= steps; i++) {
        await sleep(stepMs, signal);
        const p = interpolate(from, to, i / steps);
        await this.dispatch("touchMove", [this.touchPoint(p, id)]);
      }
      await sleep(20, signal);
      await this.dispatch("touchEnd", []);
      ended = true;
    } finally {
      // Abort, timeout or a failed touchEnd: always cancel the active touch
      // sequence so Chromium never keeps a stuck touch point.
      if (!ended) {
        await this.dispatch("touchCancel", []).catch(() => {});
      }
      this.activeTouchId = null;
    }
  }

  async release(): Promise<void> {
    if (this.activeTouchId === null) return;
    try {
      await this.dispatch("touchCancel", []).catch(() => {});
    } finally {
      this.activeTouchId = null;
    }
  }
}
