import type { Page } from "playwright";
import { KEY_TO_PLAYWRIGHT, type WhitelistedKey } from "../../contracts/action.js";
import type { CssPoint } from "./coordinates.js";
import { interpolate } from "./coordinates.js";

export function abortError(message = "Operation aborted"): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (!signal) return new Promise((r) => setTimeout(r, ms));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class DesktopInput {
  private readonly pressedKeys = new Set<string>();
  private mouseDown = false;

  constructor(private readonly page: Page) {}

  async tap(at: CssPoint, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    await this.page.mouse.move(at.x, at.y);
    await this.page.mouse.down();
    this.mouseDown = true;
    try {
      await sleep(30, signal);
    } finally {
      await this.page.mouse.up().catch(() => {});
      this.mouseDown = false;
    }
  }

  async drag(from: CssPoint, to: CssPoint, durationMs: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    const steps = Math.max(4, Math.min(90, Math.round(durationMs / 16)));
    const stepMs = durationMs / steps;
    await this.page.mouse.move(from.x, from.y);
    await this.page.mouse.down();
    this.mouseDown = true;
    try {
      for (let i = 1; i <= steps; i++) {
        await sleep(stepMs, signal);
        const p = interpolate(from, to, i / steps);
        await this.page.mouse.move(p.x, p.y);
      }
      await sleep(20, signal);
    } finally {
      await this.page.mouse.up().catch(() => {});
      this.mouseDown = false;
    }
  }

  async press(key: WhitelistedKey, durationMs: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    const pwKey = KEY_TO_PLAYWRIGHT[key];
    await this.page.keyboard.down(pwKey);
    this.pressedKeys.add(pwKey);
    try {
      await sleep(durationMs, signal);
    } finally {
      await this.page.keyboard.up(pwKey).catch(() => {});
      this.pressedKeys.delete(pwKey);
    }
  }

  /** Guaranteed input release: releases mouse buttons and every held key. */
  async release(): Promise<void> {
    for (const key of [...this.pressedKeys]) {
      await this.page.keyboard.up(key).catch(() => {});
      this.pressedKeys.delete(key);
    }
    if (this.mouseDown) {
      await this.page.mouse.up().catch(() => {});
      this.mouseDown = false;
    }
  }
}
