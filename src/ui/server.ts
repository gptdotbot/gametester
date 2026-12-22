import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { z } from "zod";
import { AppError, InvalidInputError } from "../contracts/errors.js";
import { isTerminalState } from "../contracts/run.js";
import { InvalidTransitionError } from "../runner/state-machine.js";
import { PlaytestService } from "../runner/service.js";
import { RunNotFoundError } from "../runner/store.js";
import { TOOL_VERSION } from "../report/exporter.js";
import { PathSecurityError, safeFilename } from "../security/paths.js";
import { UI_CSS, UI_HTML, UI_JS } from "./assets.js";

export interface UiServerOptions {
  dataDir?: string;
  /** Must be 127.0.0.1; any other bind address is rejected. */
  host?: string;
  /** 0 selects an ephemeral port. */
  port?: number;
  pollMs?: number;
  service?: PlaytestService;
}

export interface UiServerHandle {
  url: string;
  host: string;
  port: number;
  close(): Promise<void>;
}

class UiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "UiHttpError";
  }
}

const MAX_BODY_BYTES = 64 * 1024;

const StartRunBody = z
  .object({
    projectId: z.string().min(1),
    scenarioId: z.string().min(1),
    profileId: z.string().min(1).optional(),
    presetId: z.string().min(1).optional(),
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict();

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const HTML_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function statusForError(err: unknown): { status: number; code: string; message: string } {
  if (err instanceof UiHttpError) return { status: err.status, code: err.code, message: err.message };
  if (err instanceof RunNotFoundError) return { status: 404, code: "not_found", message: err.message };
  if (err instanceof PathSecurityError) return { status: 403, code: "forbidden", message: err.message };
  if (err instanceof AppError) {
    const map: Record<string, number> = {
      invalid_input: 400,
      unknown_target: 404,
      forbidden: 403,
      conflict: 409,
      budget_exhausted: 409,
      worker_unavailable: 503,
    };
    return { status: map[err.code] ?? 400, code: err.code, message: err.message };
  }
  if (err instanceof InvalidTransitionError) return { status: 409, code: "conflict", message: err.message };
  if (err instanceof z.ZodError) {
    return {
      status: 400,
      code: "invalid_input",
      message: err.issues.map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`).join("; "),
    };
  }
  return {
    status: 500,
    code: "internal_error",
    message: err instanceof Error ? err.message : String(err),
  };
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.byteLength,
  });
  res.end(body);
}

function sendError(res: http.ServerResponse, err: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const mapped = statusForError(err);
  sendJson(res, mapped.status, { error: mapped.code, message: mapped.message });
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const declared = Number(req.headers["content-length"] ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new UiHttpError(413, "payload_too_large", "JSON body too large");
  }
  const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
  const chunks: Buffer[] = [];
  let total = 0;
  let settled = false;
  req.on("data", (chunk: Buffer) => {
    if (settled) return;
    total += chunk.byteLength;
    if (total > MAX_BODY_BYTES) {
      settled = true;
      reject(new UiHttpError(413, "payload_too_large", "JSON body too large"));
      req.resume();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    if (settled) return;
    settled = true;
    resolve(Buffer.concat(chunks));
  });
  req.on("error", (err) => {
    if (settled) return;
    settled = true;
    reject(err);
  });
  const buf = await promise;
  if (buf.byteLength === 0) throw new UiHttpError(400, "invalid_input", "JSON body required");
  try {
    return JSON.parse(buf.toString("utf-8")) as unknown;
  } catch {
    throw new UiHttpError(400, "invalid_input", "Malformed JSON body");
  }
}

function parseIntegerParam(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new UiHttpError(400, "invalid_input", `Invalid integer parameter: ${raw}`);
  return Math.max(min, Math.min(max, n));
}

/**
 * Local-only HTTP UI server. Binds exclusively to 127.0.0.1, validates Host and
 * Origin headers, limits JSON body size and serves only registered artifacts
 * through safe realpath containment.
 */
export async function startUiServer(options: UiServerOptions = {}): Promise<UiServerHandle> {
  const host = options.host ?? "127.0.0.1";
  if (host !== "127.0.0.1") {
    throw new InvalidInputError(`UI server binds to 127.0.0.1 only (refusing ${host})`);
  }
  const requestedPort = options.port ?? 4317;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new InvalidInputError(`Invalid port: ${String(options.port)}`);
  }
  const pollMs = Math.max(100, options.pollMs ?? 400);
  const ownsService = !options.service;
  const service = options.service ?? new PlaytestService({ dataDir: options.dataDir });

  let port = requestedPort;
  const allowedHosts = new Set<string>();
  const allowedOrigins = new Set<string>();
  const activeStreams = new Set<() => void>();

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const method = req.method ?? "GET";
    // Resolve the bound port lazily as well as during startup. This keeps the
    // first request valid when listening on an ephemeral port (port 0).
    const address = server.address();
    const effectivePort = address && typeof address !== "string" ? address.port : port;
    const hostHeader = (req.headers.host ?? "").toLowerCase();
    const requestHosts = new Set([`127.0.0.1:${effectivePort}`, `localhost:${effectivePort}`]);
    const requestOrigins = new Set([`http://127.0.0.1:${effectivePort}`, `http://localhost:${effectivePort}`]);
    if (!allowedHosts.has(hostHeader) && !requestHosts.has(hostHeader)) {
      sendJson(res, 403, { error: "forbidden", message: "Invalid Host header" });
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    let segments: string[];
    try {
      segments = url.pathname
        .split("/")
        .filter((s) => s.length > 0)
        .map((s) => decodeURIComponent(s));
    } catch {
      sendJson(res, 400, { error: "invalid_input", message: "Malformed URL encoding" });
      return;
    }

    if (method === "GET" || method === "HEAD") {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        const body = Buffer.from(UI_HTML);
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": body.byteLength,
          "Content-Security-Policy": HTML_CSP,
        });
        res.end(method === "HEAD" ? undefined : body);
        return;
      }
      if (url.pathname === "/app.js") {
        const body = Buffer.from(UI_JS);
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/javascript; charset=utf-8",
          "Content-Length": body.byteLength,
        });
        res.end(method === "HEAD" ? undefined : body);
        return;
      }
      if (url.pathname === "/style.css") {
        const body = Buffer.from(UI_CSS);
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/css; charset=utf-8",
          "Content-Length": body.byteLength,
        });
        res.end(method === "HEAD" ? undefined : body);
        return;
      }
      if (url.pathname === "/favicon.ico") {
        res.writeHead(204, SECURITY_HEADERS);
        res.end();
        return;
      }
    }

    if (method === "POST") {
      const origin = req.headers.origin;
      if (origin !== undefined && !allowedOrigins.has(origin.toLowerCase()) && !requestOrigins.has(origin.toLowerCase())) {
        sendJson(res, 403, { error: "forbidden", message: "Origin not allowed" });
        return;
      }
      const fetchSite = req.headers["sec-fetch-site"];
      if (typeof fetchSite === "string" && fetchSite !== "same-origin" && fetchSite !== "none") {
        sendJson(res, 403, { error: "forbidden", message: "Cross-site request rejected" });
        return;
      }
      const contentType = (req.headers["content-type"] ?? "").toLowerCase();
      if (!contentType.startsWith("application/json")) {
        sendJson(res, 415, { error: "unsupported_media_type", message: "Content-Type must be application/json" });
        return;
      }
    }

    if (segments[0] !== "api") {
      sendJson(res, 404, { error: "not_found", message: "Not found" });
      return;
    }

    try {
      // GET /api/health
      if (segments.length === 2 && segments[1] === "health" && method === "GET") {
        sendJson(res, 200, {
          ok: true,
          version: TOOL_VERSION,
          workerAvailable: service.store.hasLiveWorker(),
        });
        return;
      }

      // GET /api/projects, GET /api/projects/:projectId
      if (segments[1] === "projects" && method === "GET") {
        if (segments.length === 2) {
          sendJson(res, 200, { projects: service.listProjects() });
          return;
        }
        if (segments.length === 3) {
          sendJson(res, 200, service.describeProject(segments[2]!));
          return;
        }
      }

      // /api/runs...
      if (segments[1] === "runs") {
        if (segments.length === 2) {
          if (method === "GET") {
            const limit = parseIntegerParam(url.searchParams.get("limit"), 50, 1, 200);
            const runs = service.store.listRuns({ limit }).map((run) => ({
              ...run,
              findingsCount: service.store.countFindings(run.runId),
              artifactCount: service.store.listArtifacts(run.runId).length,
            }));
            sendJson(res, 200, { runs });
            return;
          }
          if (method === "POST") {
            const body = StartRunBody.parse(await readJsonBody(req));
            const result = service.startRun({
              projectId: body.projectId,
              scenarioId: body.scenarioId,
              profileId: body.profileId,
              presetId: body.presetId,
              idempotencyKey: body.idempotencyKey ?? null,
            });
            sendJson(res, result.created ? 201 : 200, {
              run: result.run,
              batchId: result.batchId,
              created: result.created,
              workerAvailable: service.store.hasLiveWorker(),
            });
            return;
          }
        }

        const runId = segments[2];
        if (runId) {
          if (segments.length === 3 && method === "GET") {
            const run = service.getRun(runId);
            sendJson(res, 200, {
              run,
              findingsCount: service.store.countFindings(runId),
              artifacts: service.store.listArtifacts(runId),
            });
            return;
          }
          if (segments.length === 4 && segments[3] === "cancel" && method === "POST") {
            const result = service.cancelRun(runId);
            sendJson(res, 200, { run: result.run, alreadyTerminal: result.alreadyTerminal });
            return;
          }
          if (segments.length === 4 && segments[3] === "findings" && method === "GET") {
            const limit = parseIntegerParam(url.searchParams.get("limit"), 20, 1, 50);
            const cursor = url.searchParams.get("cursor");
            const result = service.listFindings(runId, { limit, cursor });
            sendJson(res, 200, result);
            return;
          }
          if (segments.length === 4 && segments[3] === "timeline" && method === "GET") {
            const afterSeq = parseIntegerParam(url.searchParams.get("afterSeq"), -1, -1, Number.MAX_SAFE_INTEGER);
            const events = service.getTimeline(runId, afterSeq);
            const lastSeq = events.length > 0 ? events[events.length - 1]!.seq : afterSeq;
            sendJson(res, 200, { events, lastSeq });
            return;
          }
          if (segments.length === 4 && segments[3] === "archive" && method === "GET") {
            const exported = await service.exportReport(runId);
            const stat = fs.statSync(exported.zipPath);
            res.writeHead(200, {
              ...SECURITY_HEADERS,
              "Content-Type": "application/zip",
              "Content-Length": stat.size,
              "Content-Disposition": `attachment; filename="${safeFilename(runId)}.zip"`,
            });
            fs.createReadStream(exported.zipPath).pipe(res);
            return;
          }
          if (segments.length === 5 && segments[3] === "artifacts" && method === "GET") {
            const artifactId = segments[4]!;
            const file = service.getArtifactFile(runId, artifactId);
            res.writeHead(200, {
              ...SECURITY_HEADERS,
              "Content-Type": file.artifact.mime || "application/octet-stream",
              "Content-Length": file.size,
              "Content-Disposition": `inline; filename="${safeFilename(path.basename(file.artifact.relPath))}"`,
            });
            fs.createReadStream(file.abs).pipe(res);
            return;
          }
          if (segments.length === 4 && segments[3] === "events" && method === "GET") {
            const initialRun = service.getRun(runId);
            res.writeHead(200, {
              ...SECURITY_HEADERS,
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-store, no-transform",
              Connection: "keep-alive",
              "X-Accel-Buffering": "no",
            });
            let lastSeq = -1;
            let lastRunJson = "";
            let closed = false;
            let timer: NodeJS.Timeout | undefined;
            const sendEvent = (event: string, data: unknown): void => {
              if (closed) return;
              res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
            };
            const cleanup = (): void => {
              if (closed) return;
              closed = true;
              clearInterval(timer);
              activeStreams.delete(cleanup);
            };
            activeStreams.add(cleanup);
            const tick = (): void => {
              if (closed) return;
              try {
                const run = service.getRun(runId);
                const json = JSON.stringify(run);
                if (json !== lastRunJson) {
                  lastRunJson = json;
                  sendEvent("run", run);
                }
                const events = service.getTimeline(runId, lastSeq);
                if (events.length > 0) {
                  lastSeq = events[events.length - 1]!.seq;
                  sendEvent("timeline", events);
                }
                if (isTerminalState(run.state)) {
                  const finalEvents = service.getTimeline(runId, lastSeq);
                  if (finalEvents.length > 0) {
                    lastSeq = finalEvents[finalEvents.length - 1]!.seq;
                    sendEvent("timeline", finalEvents);
                  }
                  sendEvent("end", { runId, state: run.state });
                  cleanup();
                  res.end();
                }
              } catch (err) {
                sendEvent("error", { message: err instanceof Error ? err.message : String(err) });
                cleanup();
                res.end();
              }
            };
            res.on("close", cleanup);
            timer = setInterval(tick, pollMs);
            timer.unref?.();
            sendEvent("run", initialRun);
            lastRunJson = JSON.stringify(initialRun);
            tick();
            return;
          }
        }
      }

      sendJson(res, 404, { error: "not_found", message: "Unknown API route" });
    } catch (err) {
      sendError(res, err);
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      sendError(res, err);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    if (ownsService) service.close();
    throw new Error("UI server failed to bind");
  }
  port = addr.port;
  const hostWithPort = `${host}:${port}`;
  allowedHosts.add(hostWithPort);
  allowedHosts.add(`localhost:${port}`);
  if (port === 80) {
    allowedHosts.add(host);
    allowedHosts.add("localhost");
  }
  allowedOrigins.add(`http://${hostWithPort}`);
  allowedOrigins.add(`http://localhost:${port}`);

  return {
    url: `http://${hostWithPort}`,
    host,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const stop of [...activeStreams]) stop();
        server.close(() => {
          if (ownsService) service.close();
          resolve();
        });
        server.closeAllConnections?.();
      }),
  };
}
