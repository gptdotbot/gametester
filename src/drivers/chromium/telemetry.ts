import type { BrowserContext, Page } from "playwright";
import type { TimelineEventInput } from "../../contracts/timeline.js";
import { redactText, redactUrl, sanitizeForLog } from "../../security/redaction.js";

export type TelemetryEvent = Extract<
  TimelineEventInput,
  {
    type:
      | "console.event"
      | "page.error"
      | "page.crash"
      | "webgl.context_lost"
      | "network.non2xx"
      | "network.failed"
      | "network.blocked_by_policy"
      | "perf.sample";
  }
>;

export class TelemetryCollector {
  consoleErrorCount = 0;
  pageErrorCount = 0;
  private readonly blockedUrls = new Set<string>();

  constructor(private readonly onEvent?: (event: TelemetryEvent) => void) {}

  push(event: TelemetryEvent): void {
    if (event.type === "console.event" && event.level === "error") this.consoleErrorCount++;
    if (event.type === "page.error") this.pageErrorCount++;
    this.onEvent?.(event);
  }

  markBlocked(url: string): void {
    this.blockedUrls.add(url);
  }

  attach(page: Page): void {
    page.on("console", (msg) => {
      const level = msg.type();
      const text = sanitizeForLog(msg.text(), 600);
      // Chromium logs a console error when a request is aborted by our egress
      // policy (ERR_BLOCKED_BY_CLIENT). Policy-blocked third-party analytics/ad
      // traffic is not a game error; it is already reported as
      // network.blocked_by_policy.
      if (level === "error") {
        const locationUrl = msg.location()?.url ?? "";
        if (
          /ERR_BLOCKED_BY_CLIENT|net::ERR_BLOCKED/i.test(text) ||
          (locationUrl.length > 0 && this.blockedUrls.has(locationUrl))
        ) {
          return;
        }
      }
      this.push({ type: "console.event", level, text });
    });
    page.on("pageerror", (err) => {
      this.push({
        type: "page.error",
        message: sanitizeForLog(err.message ?? String(err), 600),
        stack: err.stack ? redactText(err.stack).slice(0, 1500) : null,
      });
    });
    page.on("crash", () => {
      this.push({ type: "page.crash", message: "page crashed" });
    });
    page.on("response", (res) => {
      const status = res.status();
      if (status >= 400) {
        this.push({
          type: "network.non2xx",
          url: redactUrl(res.url()),
          status,
          method: res.request().method(),
        });
      }
    });
    page.on("requestfailed", (req) => {
      const url = req.url();
      if (this.blockedUrls.has(url)) return;
      if (!/^https?:/i.test(url)) return;
      this.push({
        type: "network.failed",
        url: redactUrl(url),
        failure: sanitizeForLog(req.failure()?.errorText ?? "failed", 200),
      });
    });
  }
}

const PERF_INIT_SCRIPT = `(() => {
  const perf = { frames: [], longTasks: 0, webglContextLost: 0, last: 0 };
  Object.defineProperty(window, "__GAME_QA_PERF__", { value: perf, writable: false, configurable: false });
  const loop = (t) => {
    if (perf.last) {
      perf.frames.push(t - perf.last);
      if (perf.frames.length > 600) perf.frames.shift();
    }
    perf.last = t;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((list) => { perf.longTasks += list.getEntries().length; })
      .observe({ entryTypes: ["longtask"] });
  } catch {}
  window.addEventListener("webglcontextlost", () => { perf.webglContextLost += 1; }, true);
})();`;

export async function installPerfProbe(context: BrowserContext): Promise<void> {
  await context.addInitScript({ content: PERF_INIT_SCRIPT });
}

export interface PerfSamplePayload {
  type: "perf.sample";
  rafP50Ms: number | null;
  rafP95Ms: number | null;
  rafP99Ms: number | null;
  longTasks: number;
  webglContextLost: number;
  jsHeapBytes: number | null;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx]!.toFixed(2));
}

export async function samplePerf(page: Page): Promise<PerfSamplePayload> {
  const raw = await page
    .evaluate(() => {
      const w = window as unknown as {
        __GAME_QA_PERF__?: {
          frames: number[];
          longTasks: number;
          webglContextLost: number;
        };
        performance: Performance & { memory?: { usedJSHeapSize?: number } };
      };
      const perf = w.__GAME_QA_PERF__;
      return {
        frames: perf ? perf.frames.slice(-600) : [],
        longTasks: perf?.longTasks ?? 0,
        webglContextLost: perf?.webglContextLost ?? 0,
        jsHeapBytes: w.performance.memory?.usedJSHeapSize ?? null,
      };
    })
    .catch(() => ({ frames: [] as number[], longTasks: 0, webglContextLost: 0, jsHeapBytes: null }));
  const sorted = [...raw.frames].sort((a, b) => a - b);
  return {
    type: "perf.sample",
    rafP50Ms: percentile(sorted, 50),
    rafP95Ms: percentile(sorted, 95),
    rafP99Ms: percentile(sorted, 99),
    longTasks: raw.longTasks,
    webglContextLost: raw.webglContextLost,
    jsHeapBytes: raw.jsHeapBytes,
  };
}
