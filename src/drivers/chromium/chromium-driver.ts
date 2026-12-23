import fs from "node:fs";
import {
  chromium,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright";
import type { Action } from "../../contracts/action.js";
import { StaleObservationError } from "../../contracts/action.js";
import type { Profile } from "../../contracts/manifest.js";
import type { Observation, Postcondition, PostconditionResult } from "../../contracts/observation.js";
import { INTERACTIVE_SELECTOR } from "../../contracts/observation.js";
import type { ResolvedTarget } from "../../target/resolver.js";
import { evaluateEgress } from "../../security/egress.js";
import { sanitizeForLog, redactUrl } from "../../security/redaction.js";
import { sanitizeUntrustedText } from "../../security/policy.js";
import { ScreenshotManager } from "../../evidence/screenshots.js";
import type { BrowserDriver, ObserveOptions } from "../driver.js";
import { TargetUnreachableError, UnsafeNavigationError } from "../driver.js";
import { normalizeToCss, viewportBox, type CssPoint } from "./coordinates.js";
import { DesktopInput, sleep } from "./input-desktop.js";
import { TouchCdpInput } from "./input-touch-cdp.js";
import { evaluatePostcondition, waitForReady } from "./readiness.js";
import {
  TelemetryCollector,
  installPerfProbe,
  samplePerf,
  type PerfSamplePayload,
  type TelemetryEvent,
} from "./telemetry.js";

export interface ChromiumDriverOptions {
  runId: string;
  profile: Profile;
  target: ResolvedTarget;
  runDir: string;
  quotaBytes: number;
  perfSampling?: boolean;
  perfSampleIntervalMs?: number;
  headless?: boolean;
  allowReload?: boolean;
  readyTimeoutMs?: number;
}

interface DomSnapshot {
  title: string;
  url: string;
  textSummary: string;
  interactiveCount: number;
  probe: unknown;
}

const MAX_REDIRECTS = 5;

const WEBGL_LOST_INIT_SCRIPT = `(() => {
  let lost = 0;
  try { window.__GAME_QA_WEBGL_LOST__ = 0; } catch {}
  window.addEventListener("webglcontextlost", () => {
    lost += 1;
    try { window.__GAME_QA_WEBGL_LOST__ = lost; } catch {}
  }, true);
})();`;

function createAbortError(reason?: unknown): Error {
  const err = new Error(
    typeof reason === "string" && reason.length > 0 ? `Aborted: ${reason}` : "Operation aborted",
  );
  err.name = "AbortError";
  return err;
}

/** Race a driver operation against an AbortSignal (hard deadline propagation). */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(createAbortError(signal.reason));
  }
  const { promise: raced, resolve, reject } = Promise.withResolvers<T>();
  const onAbort = () => {
    promise.catch(() => {});
    reject(createAbortError(signal.reason));
  };
  signal.addEventListener("abort", onAbort, { once: true });
  promise.then(
    (value) => {
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    },
    (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(err);
    },
  );
  return raced;
}

const DOM_SNAPSHOT_FN = (selector: string): DomSnapshot => {
  const w = window as unknown as { __GAME_QA_PROBE__?: unknown };
  let probe: unknown = null;
  try {
    const p = w.__GAME_QA_PROBE__;
    if (p !== null && p !== undefined) {
      const json = JSON.stringify(p);
      if (json.length <= 16000) probe = JSON.parse(json) as unknown;
    }
  } catch {
    probe = null;
  }
  const bodyText = document.body?.innerText ?? "";
  const interactive = document.querySelectorAll(selector).length;
  return {
    title: document.title ?? "",
    url: window.location.href,
    textSummary: bodyText.slice(0, 2000),
    interactiveCount: interactive,
    probe,
  };
};

export class ChromiumDriver implements BrowserDriver {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cdp: CDPSession | null = null;
  private desktop: DesktopInput | null = null;
  private touch: TouchCdpInput | null = null;
  private readonly telemetryQueue: TelemetryEvent[] = [];
  private readonly telemetry: TelemetryCollector;
  private readonly screenshots: ScreenshotManager;
  private readonly pixelSamples = new Map<string, Uint8Array>();
  private seq = 0;
  private latestObservationId: string | null = null;
  private perfTimer: NodeJS.Timeout | null = null;
  private perfLast: PerfSamplePayload | null = null;
  private starting = false;
  private latestFramePng: Buffer | null = null;
  private webglLostSeen = 0;

  constructor(private readonly options: ChromiumDriverOptions) {
    this.telemetry = new TelemetryCollector((event) => this.telemetryQueue.push(event));
    this.screenshots = new ScreenshotManager(options.runDir, options.quotaBytes);
  }

  get profile(): Profile {
    return this.options.profile;
  }

  get screenshotStats(): { totalBytes: number; droppedCount: number; savedCount: number } {
    return {
      totalBytes: this.screenshots.totalBytes,
      droppedCount: this.screenshots.droppedCount,
      savedCount: this.screenshots.savedCount,
    };
  }

  get pageUrl(): string {
    return this.page?.url() ?? "about:blank";
  }

  getStats(): { screenshotsSaved: number; screenshotsDropped: number; artifactBytes: number } {
    return {
      screenshotsSaved: this.screenshots.savedCount,
      screenshotsDropped: this.screenshots.droppedCount,
      artifactBytes: this.screenshots.totalBytes,
    };
  }

  getLatestFrameDataUrl(maxBytes = 2_000_000): string | null {
    const png = this.latestFramePng;
    if (!png || png.byteLength > maxBytes) return null;
    return `data:image/png;base64,${png.toString("base64")}`;
  }

  private requirePage(): Page {
    if (!this.page) throw new Error("Driver not started");
    return this.page;
  }

  private assertSafeLocation(): void {
    const page = this.requirePage();
    const url = page.url();
    if (!url || url === "about:blank") return;
    const u = new URL(url);
    if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return;
    if (!this.options.target.egress.allowedOrigins.includes(u.origin)) {
      throw new UnsafeNavigationError(redactUrl(url));
    }
  }

  async start(signal?: AbortSignal): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    const { profile, target } = this.options;
    const artifactsRoot = `${this.options.runDir}`;
    fs.mkdirSync(artifactsRoot, { recursive: true });

    // Chromium sandbox stays enabled by default. CI (or a restricted container)
    // must explicitly opt in via GAMEPLAY_QA_CHROMIUM_NO_SANDBOX=1.
    const noSandbox = process.env.GAMEPLAY_QA_CHROMIUM_NO_SANDBOX === "1";
    const locale = profile.locale ?? "en-US";
    const browser = await chromium.launch({
      headless: this.options.headless ?? true,
      chromiumSandbox: !noSandbox,
      args: [
        ...(noSandbox ? ["--no-sandbox"] : []),
        ...(profile.audioMuted !== false ? ["--mute-audio"] : []),
        `--lang=${locale}`,
        "--autoplay-policy=no-user-gesture-required",
        "--enable-unsafe-swiftshader",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--no-first-run",
      ],
    });
    this.browser = browser;

    const context = await browser.newContext({
      viewport: profile.viewport,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: profile.isMobile,
      hasTouch: profile.hasTouch,
      userAgent: profile.userAgent,
      acceptDownloads: false,
      serviceWorkers: "block",
      locale,
    });
    this.context = context;

    // Every HTTP(S) request is fetched manually hop by hop with maxRedirects: 0
    // so redirect targets are egress-checked BEFORE Chromium can touch them.
    await context.route("**/*", async (route) => {
      const req = route.request();
      const originalUrl = req.url();
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(originalUrl);
      } catch {
        parsedUrl = null;
      }
      if (!parsedUrl || (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:")) {
        await route.continue().catch(() => {});
        return;
      }

      let currentUrl = originalUrl;
      let method = req.method().toUpperCase();
      let headers: Record<string, string> = {};
      let postData: Buffer | null = null;
      try {
        headers = await req.allHeaders();
      } catch {
        headers = {};
      }
      if (method !== "GET" && method !== "HEAD") {
        try {
          postData = req.postDataBuffer();
        } catch {
          postData = null;
        }
      }
      delete headers["host"];
      delete headers["content-length"];
      const dropBodyHeaders = () => {
        delete headers["content-length"];
        delete headers["content-type"];
        delete headers["transfer-encoding"];
      };

      const block = async (blockedUrl: string, reason: string): Promise<void> => {
        this.telemetry.markBlocked(originalUrl);
        this.telemetry.push({
          type: "network.blocked_by_policy",
          url: redactUrl(blockedUrl),
          reason,
        });
        await route.abort("blockedbyclient").catch(() => {});
      };

      let redirects = 0;
      try {
        for (let hop = 0; ; hop++) {
          const decision = await evaluateEgress(target.egress, currentUrl);
          if (!decision.allowed) {
            const baseReason = decision.reason ?? "blocked";
            await block(currentUrl, hop === 0 ? baseReason : `redirect_${baseReason}`);
            return;
          }

          let response: APIResponse;
          if (hop === 0) {
            response = await route.fetch({ maxRedirects: 0 });
          } else {
            response = await route.fetch({
              url: currentUrl,
              maxRedirects: 0,
              method,
              headers,
              ...(postData ? { postData } : {}),
            });
          }

          const status = response.status();
          const isRedirect =
            status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
          if (!isRedirect) {
            await route.fulfill({ response });
            return;
          }
          const location = response.headers()["location"];
          if (!location) {
            await block(currentUrl, "invalid_redirect");
            return;
          }
          redirects++;
          if (redirects > MAX_REDIRECTS) {
            await block(currentUrl, "too_many_redirects");
            return;
          }
          let nextUrl: string;
          try {
            nextUrl = new URL(location, currentUrl).toString();
          } catch {
            await block(currentUrl, "invalid_redirect");
            return;
          }
          if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
            method = "GET";
            postData = null;
            dropBodyHeaders();
          }
          currentUrl = nextUrl;
        }
      } catch {
        await route.abort("failed").catch(() => {});
      }
    });

    if (typeof context.routeWebSocket === "function") {
      await context
        .routeWebSocket(/.*/, (ws) => {
          const url = ws.url();
          try {
            const u = new URL(url);
            const allowed = target.egress.allowedOrigins.includes(u.origin);
            if (!allowed) {
              this.telemetry.push({
                type: "network.blocked_by_policy",
                url: redactUrl(url),
                reason: `ws_origin_not_allowed:${u.origin}`,
              });
              ws.close({ code: 1008, reason: "blocked_by_policy" });
              return;
            }
          } catch {
            ws.close({ code: 1008, reason: "blocked_by_policy" });
            return;
          }
          ws.connectToServer();
        })
        .catch(() => {});
    }

    await context.addInitScript({ content: WEBGL_LOST_INIT_SCRIPT });
    if (this.options.perfSampling) {
      await installPerfProbe(context);
    }

    const page = await context.newPage();
    this.page = page;
    // Isolate popups opened by the game (the main page is already assigned).
    context.on("page", (p) => {
      if (p !== this.page) void p.close().catch(() => {});
    });
    this.telemetry.attach(page);
    page.on("dialog", (d) => {
      void d.dismiss().catch(() => {});
    });
    this.desktop = new DesktopInput(page);

    if (profile.hasTouch || profile.isMobile) {
      this.cdp = await context.newCDPSession(page);
      this.touch = new TouchCdpInput(page, this.cdp);
    }

    try {
      await raceAbort(
        page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 20000 }),
        signal,
      );
    } catch (e) {
      await this.close();
      if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) {
        throw createAbortError(signal?.reason);
      }
      throw new TargetUnreachableError(
        `Failed to open target ${redactUrl(target.url)}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const readiness = await waitForReady(page, this.options.readyTimeoutMs ?? 8000, signal);
    if (!readiness.ready) {
      await this.close();
      if (signal?.aborted) throw createAbortError(signal.reason);
      throw new TargetUnreachableError(`Target not ready: ${readiness.detail}`);
    }
    this.assertSafeLocation();

    if (this.options.perfSampling) {
      const interval = Math.max(200, this.options.perfSampleIntervalMs ?? 1000);
      this.perfTimer = setInterval(() => {
        void this.samplePerf()
          .then((sample) => {
            if (sample) this.perfLast = sample;
          })
          .catch(() => {});
      }, interval);
      this.perfTimer.unref?.();
    }
    this.starting = false;
  }

  async observe(options: ObserveOptions = {}, signal?: AbortSignal): Promise<Observation> {
    const page = this.requirePage();
    this.assertSafeLocation();
    this.seq++;
    const observationId = `obs_${String(this.seq).padStart(6, "0")}`;
    const snap = await raceAbort(page.evaluate(DOM_SNAPSHOT_FN, INTERACTIVE_SELECTOR), signal);
    const viewportCss = page.viewportSize() ?? this.options.profile.viewport;
    const pngBuffer = await raceAbort(page.screenshot({ type: "png", scale: "css" }), signal);
    this.latestFramePng = pngBuffer;
    const saved = this.screenshots.savePng(pngBuffer, {
      observationId,
      seq: this.seq,
      critical: options.critical,
    });
    const webglLost = await raceAbort(
      page
        .evaluate(() => {
          const w = window as unknown as { __GAME_QA_WEBGL_LOST__?: number };
          return typeof w.__GAME_QA_WEBGL_LOST__ === "number" ? w.__GAME_QA_WEBGL_LOST__ : 0;
        })
        .catch(() => 0),
      signal,
    );
    if (webglLost > this.webglLostSeen) {
      this.telemetry.push({ type: "webgl.context_lost", count: webglLost - this.webglLostSeen });
    }
    this.webglLostSeen = webglLost;
    this.pixelSamples.set(observationId, saved.pixelSample);
    if (this.pixelSamples.size > 12) {
      const oldest = this.pixelSamples.keys().next().value;
      if (oldest !== undefined) this.pixelSamples.delete(oldest);
    }
    const observation: Observation = {
      observationId,
      runId: this.options.runId,
      seq: this.seq,
      capturedAt: new Date().toISOString(),
      viewportCss: { width: viewportCss.width, height: viewportCss.height },
      imagePixels: saved.imagePixels,
      screenshotRelPath: saved.thumb?.relPath ?? saved.canonicalRelPath ?? null,
      fullPngRelPath: saved.full?.relPath ?? null,
      url: redactUrl(snap.url),
      title: sanitizeForLog(snap.title, 200),
      textSummary: sanitizeUntrustedText(snap.textSummary, 2000),
      interactiveCount: snap.interactiveCount,
      visualHash: saved.visualHash,
      visualHashMasked: saved.visualHashMasked,
      duplicateOfPrevious: saved.duplicate,
      canonicalScreenshotRelPath: saved.canonicalRelPath,
      probe: snap.probe ?? null,
    };
    this.latestObservationId = observationId;
    return observation;
  }

  async perform(action: Action, before: Observation, signal?: AbortSignal): Promise<void> {
    if (action.observationId !== this.latestObservationId) {
      throw new StaleObservationError(action.observationId, this.latestObservationId);
    }
    const page = this.requirePage();
    const desktop = this.desktop;
    if (!desktop) throw new Error("Driver not started");
    const box = viewportBox(before.viewportCss);
    const useTouch = this.options.profile.hasTouch || this.options.profile.isMobile;

    try {
      switch (action.kind) {
        case "tap": {
          const at = normalizeToCss(action.at, box);
          if (useTouch && this.touch) await this.touch.tap(at, signal);
          else await desktop.tap(at, signal);
          await sleep(120, signal);
          break;
        }
        case "drag": {
          const from = normalizeToCss(action.from, box);
          const to = normalizeToCss(action.to, box);
          if (useTouch && this.touch) await this.touch.drag(from, to, action.durationMs, signal);
          else await desktop.drag(from, to, action.durationMs, signal);
          await sleep(150, signal);
          break;
        }
        case "press": {
          await desktop.press(action.key, action.durationMs, signal);
          await sleep(100, signal);
          break;
        }
        case "wait": {
          await sleep(action.durationMs, signal);
          break;
        }
        case "reload": {
          if (!this.options.allowReload) {
            throw new Error("Reload is not allowed by this scenario");
          }
          await this.releaseInputs();
          await raceAbort(
            page.reload({ waitUntil: "domcontentloaded", timeout: 20000 }),
            signal,
          );
          const readiness = await waitForReady(page, this.options.readyTimeoutMs ?? 8000, signal);
          if (!readiness.ready) throw new TargetUnreachableError(`Target not ready after reload: ${readiness.detail}`);
          await sleep(100, signal);
          break;
        }
      }
      this.assertSafeLocation();
    } catch (err) {
      await this.releaseInputs().catch(() => {});
      throw err;
    }
  }

  async checkPostcondition(
    pc: Postcondition,
    before: Observation,
    after: Observation,
    signal?: AbortSignal,
  ): Promise<PostconditionResult> {
    const page = this.requirePage();
    return evaluatePostcondition(
      page,
      pc,
      {
        before,
        after,
        pixelSampleBefore: this.pixelSamples.get(before.observationId) ?? null,
        pixelSampleAfter: this.pixelSamples.get(after.observationId) ?? null,
        consoleErrorCount: this.telemetry.consoleErrorCount,
        waitMs: 1200,
      },
      signal,
    );
  }

  async samplePerf(): Promise<PerfSamplePayload | null> {
    if (!this.options.perfSampling) return null;
    const page = this.page;
    if (!page) return null;
    const sample = await samplePerf(page);
    this.perfLast = sample;
    return sample;
  }

  drainTelemetry(): TelemetryEvent[] {
    if (this.telemetryQueue.length === 0) return [];
    return this.telemetryQueue.splice(0, this.telemetryQueue.length);
  }

  async releaseInputs(): Promise<void> {
    await this.desktop?.release().catch(() => {});
    await this.touch?.release().catch(() => {});
  }

  async close(): Promise<void> {
    if (this.perfTimer) {
      clearInterval(this.perfTimer);
      this.perfTimer = null;
    }
    await this.releaseInputs().catch(() => {});
    const context = this.context;
    const browser = this.browser;
    this.page = null;
    this.context = null;
    this.browser = null;
    this.cdp = null;
    this.desktop = null;
    this.touch = null;
    this.latestFramePng = null;
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}
