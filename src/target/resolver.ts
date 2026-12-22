import fs from "node:fs";
import path from "node:path";
import type { Target } from "../contracts/manifest.js";
import { isLoopbackUrl } from "../contracts/manifest.js";
import { buildEgressPolicy, type EgressPolicy } from "../security/egress.js";
import { redactUrl } from "../security/redaction.js";
import { startStaticServer, type BuildManifest, type StaticServerHandle } from "./static-server.js";

export interface ResolvedTarget {
  targetId: string;
  type: Target["type"];
  /** Full URL the browser navigates to (may contain non-sensitive query like bug=clip). */
  url: string;
  origin: string;
  egress: EgressPolicy;
  buildManifest: BuildManifest | null;
  close(): Promise<void>;
}

export class TargetResolutionError extends Error {
  readonly code = "target_unreachable";
  constructor(message: string) {
    super(message);
    this.name = "TargetResolutionError";
  }
}

function appendQuery(url: string, query: string | undefined): string {
  if (!query) return url;
  const q = query.replace(/^\?/, "");
  return `${url}${url.includes("?") ? "&" : "?"}${q}`;
}

export async function resolveTarget(
  target: Target,
  options: { baseDir: string },
): Promise<ResolvedTarget> {
  if (target.type === "static-dir") {
    const dir = path.isAbsolute(target.dir) ? target.dir : path.resolve(options.baseDir, target.dir);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      throw new TargetResolutionError(`static-dir target not found: ${dir}`);
    }
    const server: StaticServerHandle = await startStaticServer(dir, { entry: target.entry });
    const entry = target.entry.replace(/^\/+/, "");
    const url = appendQuery(`${server.url}/${entry}`, target.query);
    const egress = buildEgressPolicy(target, server.url);
    return {
      targetId: target.id,
      type: target.type,
      url,
      origin: new URL(server.url).origin,
      egress,
      buildManifest: server.buildManifest,
      close: () => server.close(),
    };
  }

  if (target.type === "local-url") {
    if (!isLoopbackUrl(target.url)) {
      throw new TargetResolutionError(`local-url must be loopback: ${redactUrl(target.url)}`);
    }
    const url = appendQuery(target.url, target.query);
    const egress = buildEgressPolicy(target, target.url);
    return {
      targetId: target.id,
      type: target.type,
      url,
      origin: new URL(target.url).origin,
      egress,
      buildManifest: null,
      close: async () => {},
    };
  }

  const u = new URL(target.url);
  if (u.protocol !== "https:") {
    throw new TargetResolutionError(`https-url target must use https: ${redactUrl(target.url)}`);
  }
  const url = appendQuery(target.url, target.query);
  const egress = buildEgressPolicy(target, target.url);
  return {
    targetId: target.id,
    type: target.type,
    url,
    origin: u.origin,
    egress,
    buildManifest: null,
    close: async () => {},
  };
}
