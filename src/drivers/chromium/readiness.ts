import type { Page } from "playwright";
import type { Postcondition, PostconditionResult, Observation } from "../../contracts/observation.js";
import { extractProbePath } from "../../contracts/observation.js";

export type ReadinessPhase = "active" | "splash" | "error" | "blank" | "timeout";

export interface ReadinessResult {
  ready: boolean;
  detail: string;
  phase: ReadinessPhase;
}

function createAbortError(): Error {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name: unknown }).name === "AbortError"
  );
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Wait for a playable surface, not merely networkidle. */
export async function waitForReady(
  page: Page,
  timeoutMs = 8000,
  signal?: AbortSignal,
): Promise<ReadinessResult> {
  const aborted = (): ReadinessResult => ({ ready: false, detail: "aborted", phase: "timeout" });
  if (signal?.aborted) return aborted();

  const loadState = async (state: "domcontentloaded" | "load"): Promise<boolean> => {
    if (signal?.aborted) return false;
    const wait = page.waitForLoadState(state, { timeout: timeoutMs }).catch(() => {});
    if (!signal) {
      await wait;
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      const onAbort = () => resolve(false);
      signal.addEventListener("abort", onAbort, { once: true });
      void wait.then(() => {
        signal.removeEventListener("abort", onAbort);
        resolve(!signal.aborted);
      });
    });
  };

  if (!(await loadState("domcontentloaded"))) return aborted();
  if (!(await loadState("load"))) return aborted();

  const deadline = Date.now() + timeoutMs;
  let lastDetail = "unknown";

  while (Date.now() < deadline) {
    if (signal?.aborted) return aborted();
    const r = await page
      .evaluate(() => {
        const w = window as unknown as { __GAME_QA_PROBE__?: { ready?: boolean } };
        let probe: { ready?: boolean } | null = null;
        try {
          probe = w.__GAME_QA_PROBE__ ?? null;
        } catch {
          probe = null;
        }
        const bodyText = (document.body?.innerText ?? "").trim();

        // Error screens win immediately: waiting will never make them ready.
        const fatalText =
          /(fatal error|failed to load|uncaught exception|\bexception\b|webgl (?:is )?not supported|something went wrong|an error occurred)/i;
        const errorSelectors = "[data-qa-error], .error-screen, #error-screen, [role='alert']";
        for (const el of Array.from(document.querySelectorAll(errorSelectors))) {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
          const text = (el.textContent ?? "").trim();
          if (text.length === 0) continue;
          // A generic role=alert (e.g. an in-game notification) is only an error
          // screen when its text looks like a fatal/error message.
          const isErrorMarker =
            el.hasAttribute("data-qa-error") ||
            el.classList.contains("error-screen") ||
            el.id === "error-screen";
          if (isErrorMarker || fatalText.test(text)) {
            return { phase: "error" as const, detail: `error-screen:${text.slice(0, 120)}` };
          }
        }
        if (fatalText.test(bodyText)) {
          return { phase: "error" as const, detail: `error-text:${bodyText.slice(0, 120)}` };
        }

        if (probe && probe.ready === true) return { phase: "active" as const, detail: "probe" };

        // Splash/loading overlays keep the page not ready until they disappear.
        const splashSelectors = "[data-qa-splash], .splash, .loading, .preloader, #loading";
        for (const el of Array.from(document.querySelectorAll(splashSelectors))) {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
          return { phase: "splash" as const, detail: "splash-element" };
        }
        let hasCanvas = false;
        for (const el of Array.from(document.querySelectorAll("canvas"))) {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
          hasCanvas = true;
          break;
        }
        let interactive = false;
        for (const el of Array.from(
          document.querySelectorAll("button, [role='button'], a, input, select, textarea"),
        )) {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
          interactive = true;
          break;
        }
        if (probe && probe.ready === false) {
          return { phase: "splash" as const, detail: "probe-not-ready" };
        }
        const loadingText = /^(loading|please wait|initiali[sz]ing|preparing|starting)\b/i.test(bodyText);
        if (loadingText && !hasCanvas && !interactive) {
          return { phase: "splash" as const, detail: "loading-text" };
        }

        if (document.querySelector("[data-qa-ready]")) {
          return { phase: "active" as const, detail: "data-qa-ready" };
        }
        if (hasCanvas) return { phase: "active" as const, detail: "canvas" };
        if (interactive) return { phase: "active" as const, detail: "interactive" };
        if (bodyText.length > 0) return { phase: "active" as const, detail: "text" };
        return { phase: "blank" as const, detail: `blank:${document.readyState}` };
      })
      .catch((err: unknown) => {
        if (isAbortError(err) || signal?.aborted) return { phase: "timeout" as const, detail: "aborted" };
        const msg = err instanceof Error ? err.message : String(err);
        return { phase: "blank" as const, detail: `evaluate_error:${msg.slice(0, 120)}` };
      });

    if (signal?.aborted || r.detail === "aborted") return aborted();
    lastDetail = r.detail;
    if (r.phase === "active") return { ready: true, detail: r.detail, phase: "active" };
    if (r.phase === "error") return { ready: false, detail: r.detail, phase: "error" };
    try {
      await abortableDelay(100, signal);
    } catch {
      return aborted();
    }
  }
  return { ready: false, detail: `timeout:${lastDetail}`, phase: "timeout" };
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
  signal?: AbortSignal,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) throw createAbortError();
    if (await check().catch((err: unknown) => {
      if (isAbortError(err) || signal?.aborted) throw createAbortError();
      return false;
    })) {
      return true;
    }
    if (Date.now() >= deadline) return false;
    await abortableDelay(intervalMs, signal);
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
  signal?: AbortSignal,
): Promise<PostconditionResult> {
  const waitMs = ctx.waitMs ?? 1200;
  if (signal?.aborted) throw createAbortError();
  try {
    switch (pc.type) {
      case "textVisible": {
        const ok = await pollUntil(
          () =>
            page.evaluate((needle) => {
              return (document.body?.innerText ?? "").includes(needle);
            }, pc.text),
          waitMs,
          100,
          signal,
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
        }, waitMs, 100, signal);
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
        }, waitMs, 100, signal);
        return {
          ok,
          detail: ok ? `selector absent: ${pc.selector}` : `selector still visible: ${pc.selector}`,
        };
      }
      case "noHorizontalOverflow": {
        await abortableDelay(100, signal);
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
        if (signal?.aborted) throw createAbortError();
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
        }, waitMs, 100, signal);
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
          100,
          signal,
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
    if (isAbortError(e) || signal?.aborted) throw createAbortError();
    return { ok: false, detail: `postcondition error: ${e instanceof Error ? e.message : String(e)}` };
  }
}
