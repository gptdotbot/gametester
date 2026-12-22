import type { Page } from "playwright";
import type { Postcondition, PostconditionResult, Observation } from "../../contracts/observation.js";
import { extractProbePath } from "../../contracts/observation.js";

export interface ReadinessResult {
  ready: boolean;
  detail: string;
}

/** Wait for a playable surface, not merely networkidle. */
export async function waitForReady(page: Page, timeoutMs = 8000): Promise<ReadinessResult> {
  await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});
  await page.waitForLoadState("load", { timeout: timeoutMs }).catch(() => {});
  const deadline = Date.now() + timeoutMs;
  let lastDetail = "unknown";
  while (Date.now() < deadline) {
    const r = await page
      .evaluate(() => {
        const w = window as unknown as { __GAME_QA_PROBE__?: { ready?: boolean } };
        try {
          const probe = w.__GAME_QA_PROBE__;
          if (probe && probe.ready === true) return { ready: true, detail: "probe" };
        } catch {
          /* ignore probe errors */
        }
        if (document.querySelector("[data-qa-ready]")) return { ready: true, detail: "data-qa-ready" };
        const canvas = document.querySelector("canvas");
        if (canvas) {
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { ready: true, detail: "canvas" };
        }
        const interactive = document.querySelectorAll("button, [role='button'], a, input");
        for (const el of interactive) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { ready: true, detail: "interactive" };
        }
        const text = (document.body?.innerText ?? "").trim();
        if (text.length > 0) return { ready: true, detail: "text" };
        return { ready: document.readyState === "complete", detail: document.readyState };
      })
      .catch(() => ({ ready: false, detail: "evaluate_error" }));
    lastDetail = r.detail;
    if (r.ready) return r;
    await page.waitForTimeout(100);
  }
  return { ready: false, detail: `timeout:${lastDetail}` };
}

export interface PostconditionContext {
  before: Observation;
  after: Observation;
  pixelSampleBefore: Uint8Array | null;
  pixelSampleAfter: Uint8Array | null;
  consoleErrorCount: number;
  waitMs?: number;
}

async function pollUntil(
  check: () => Promise<boolean>,
  timeoutMs: number,
  intervalMs = 100,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check().catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function readProbeInPage(): unknown {
  try {
    const w = window as unknown as { __GAME_QA_PROBE__?: unknown };
    const p = w.__GAME_QA_PROBE__;
    if (p === null || p === undefined) return null;
    return JSON.parse(JSON.stringify(p)) as unknown;
  } catch {
    return null;
  }
}

function compareProbe(
  actual: unknown,
  op: "eq" | "gte" | "lte" | "truthy",
  expected: unknown,
): boolean {
  switch (op) {
    case "truthy":
      return Boolean(actual);
    case "eq":
      return actual === expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
  }
}

export function pixelDiffRatio(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let changed = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(a[i]! - b[i]!) > 12) changed++;
  }
  return changed / n;
}

/** Evaluate an observable postcondition after an action. */
export async function evaluatePostcondition(
  page: Page,
  pc: Postcondition,
  ctx: PostconditionContext,
): Promise<PostconditionResult> {
  const waitMs = ctx.waitMs ?? 1200;
  try {
    switch (pc.type) {
      case "textVisible": {
        const ok = await pollUntil(
          () =>
            page.evaluate((needle) => {
              return (document.body?.innerText ?? "").includes(needle);
            }, pc.text),
          waitMs,
        );
        return { ok, detail: ok ? `text visible: ${pc.text}` : `text not visible: ${pc.text}` };
      }
      case "selectorVisible": {
        const ok = await pollUntil(async () => {
          const loc = page.locator(pc.selector).first();
          if ((await loc.count()) === 0) return false;
          if (!(await loc.isVisible())) return false;
          const box = await loc.boundingBox();
          if (!box || box.width <= 0 || box.height <= 0) return false;
          const vp = page.viewportSize();
          if (vp) {
            if (box.x + box.width <= 0 || box.y + box.height <= 0) return false;
            if (box.x >= vp.width || box.y >= vp.height) return false;
          }
          return true;
        }, waitMs);
        return {
          ok,
          detail: ok ? `selector visible: ${pc.selector}` : `selector not visible: ${pc.selector}`,
        };
      }
      case "selectorAbsent": {
        const ok = await pollUntil(async () => {
          const loc = page.locator(pc.selector).first();
          if ((await loc.count()) === 0) return true;
          return !(await loc.isVisible());
        }, waitMs);
        return {
          ok,
          detail: ok ? `selector absent: ${pc.selector}` : `selector still visible: ${pc.selector}`,
        };
      }
      case "noHorizontalOverflow": {
        await page.waitForTimeout(100);
        const r = await page
          .evaluate((selector) => {
            const el = document.querySelector(selector);
            if (!el) return { found: false, overflow: true, detail: "selector not found" };
            const rect = el.getBoundingClientRect();
            const scrollW = (el as HTMLElement).scrollWidth;
            const clientW = (el as HTMLElement).clientWidth;
            // Mobile emulation can expand window.innerWidth to the overflowing
            // layout width; compare against the visual/layout viewport minimum.
            const vw = Math.min(
              window.innerWidth,
              document.documentElement.clientWidth,
              window.visualViewport?.width ?? window.innerWidth,
            );
            const vh = Math.min(
              window.innerHeight,
              document.documentElement.clientHeight,
              window.visualViewport?.height ?? window.innerHeight,
            );
            const overflowX = scrollW > clientW + 1 || rect.right > vw + 1 || rect.left < -1;
            const overflowY = rect.bottom > vh + 1 || rect.top < -1;
            return {
              found: true,
              overflow: overflowX || overflowY,
              detail: `scrollWidth=${scrollW} clientWidth=${clientW} rect=[${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)}] viewport=${Math.round(vw)}x${Math.round(vh)}`,
            };
          }, pc.selector)
          .catch((e: unknown) => ({ found: false, overflow: true, detail: String(e) }));
        return {
          ok: r.found && !r.overflow,
          detail: r.detail,
        };
      }
      case "probe": {
        let lastValue: unknown;
        const ok = await pollUntil(async () => {
          const probe = await page.evaluate(readProbeInPage);
          lastValue = extractProbePath(probe, pc.path);
          return compareProbe(lastValue, pc.op, pc.value);
        }, waitMs);
        return {
          ok,
          detail: `probe.${pc.path} ${pc.op} ${JSON.stringify(pc.value ?? null)} -> ${JSON.stringify(lastValue ?? null)}`,
        };
      }
      case "pixelChanged": {
        if (!ctx.pixelSampleBefore || !ctx.pixelSampleAfter) {
          return { ok: false, detail: "pixel samples unavailable" };
        }
        const ratio = pixelDiffRatio(ctx.pixelSampleBefore, ctx.pixelSampleAfter);
        return {
          ok: ratio >= pc.minRatio,
          detail: `pixel diff ratio=${ratio.toFixed(4)} min=${pc.minRatio}`,
        };
      }
      case "storageEquals": {
        const ok = await pollUntil(
          () =>
            page.evaluate(
              ([k, v]) => {
                try {
                  return window.localStorage.getItem(k) === v;
                } catch {
                  return false;
                }
              },
              [pc.key, pc.value] as [string, string],
            ),
          waitMs,
        );
        return {
          ok,
          detail: ok ? `localStorage ${pc.key} equals expected` : `localStorage ${pc.key} mismatch`,
        };
      }
      case "noConsoleErrors": {
        const ok = ctx.consoleErrorCount === 0;
        return {
          ok,
          detail: `console errors: ${ctx.consoleErrorCount}`,
        };
      }
    }
  } catch (e) {
    return { ok: false, detail: `postcondition error: ${e instanceof Error ? e.message : String(e)}` };
  }
}
