import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { AppError } from "../contracts/errors.js";
import { ARTIFACT_ID_PATTERN, RUN_ID_PATTERN } from "../security/paths.js";
import type { PlaytestService } from "../runner/service.js";

export interface ResourceTemplateDefinition {
  uriTemplate: string;
  name: string;
  description: string;
  mimeType: string;
}

export const RESOURCE_TEMPLATES: ResourceTemplateDefinition[] = [
  {
    uriTemplate: "playtest://runs/{runId}/report",
    name: "Run report",
    description: "Standard six-section Turkish markdown report for a run.",
    mimeType: "text/markdown",
  },
  {
    uriTemplate: "playtest://runs/{runId}/findings",
    name: "Run findings",
    description: "Validated findings JSON for a run.",
    mimeType: "application/json",
  },
  {
    uriTemplate: "playtest://runs/{runId}/artifacts/{artifactId}",
    name: "Run artifact",
    description: "Registered artifact (screenshot, report, timeline) by artifactId.",
    mimeType: "application/octet-stream",
  },
];

export interface ResourceDescriptor {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export function listResources(service: PlaytestService): ResourceDescriptor[] {
  const out: ResourceDescriptor[] = [];
  for (const run of service.store.listRuns({ limit: 20 })) {
    out.push({
      uri: `playtest://runs/${run.runId}/report`,
      name: `Report ${run.runId}`,
      description: `Report for run ${run.runId} (${run.state})`,
      mimeType: "text/markdown",
    });
    out.push({
      uri: `playtest://runs/${run.runId}/findings`,
      name: `Findings ${run.runId}`,
      description: `Findings for run ${run.runId} (${run.state})`,
      mimeType: "application/json",
    });
  }
  return out;
}

export interface ResourceReadResult {
  contents: Array<{ uri: string; mimeType: string; text?: string; blob?: string }>;
}

function forbidden(message: string): never {
  throw new McpError(ErrorCode.InvalidParams, `forbidden: ${message}`);
}

/**
 * Parse and validate playtest:// URIs. Traversal, encoded separators, unknown
 * hosts, malformed runIds/artifactIds and unregistered artifacts are forbidden.
 */
export function parsePlaytestUri(rawUri: string): { runId: string; kind: "report" | "findings" | "artifact"; artifactId?: string } {
  if (typeof rawUri !== "string" || rawUri.length === 0 || rawUri.length > 512) {
    forbidden("invalid resource URI");
  }
  if (/\.\.|%2e|%2f|%5c|%25|\||\\|\0/i.test(rawUri)) {
    forbidden("path traversal rejected");
  }
  let url: URL;
  try {
    url = new URL(rawUri);
  } catch {
    forbidden("malformed URI");
  }
  if (url.protocol !== "playtest:" || url.hostname !== "runs") {
    forbidden(`unsupported resource URI: ${rawUri}`);
  }
  if (url.search || url.hash || url.username || url.password) {
    forbidden("query, fragment and credentials are not allowed in resource URIs");
  }
  const segments = url.pathname
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => decodeURIComponent(s));
  if (segments.length < 2) forbidden("incomplete resource URI");
  const runId = segments[0]!;
  if (!RUN_ID_PATTERN.test(runId)) forbidden("invalid runId");
  const resource = segments[1]!;
  if (resource === "report" && segments.length === 2) {
    return { runId, kind: "report" };
  }
  if (resource === "findings" && segments.length === 2) {
    return { runId, kind: "findings" };
  }
  if (resource === "artifacts" && segments.length === 3) {
    const artifactId = segments[2]!;
    if (!ARTIFACT_ID_PATTERN.test(artifactId)) forbidden("invalid artifactId");
    return { runId, kind: "artifact", artifactId };
  }
  forbidden("unsupported resource path");
}

export function readResource(service: PlaytestService, rawUri: string): ResourceReadResult {
  const parsed = parsePlaytestUri(rawUri);
  try {
    if (parsed.kind === "report") {
      const r = service.readReportResource(parsed.runId);
      return { contents: [{ uri: rawUri, mimeType: r.mimeType, text: r.text }] };
    }
    if (parsed.kind === "findings") {
      const r = service.readFindingsResource(parsed.runId);
      return { contents: [{ uri: rawUri, mimeType: r.mimeType, text: r.text }] };
    }
    const r = service.readArtifactResource(parsed.runId, parsed.artifactId!);
    if (r.text !== undefined) {
      return { contents: [{ uri: rawUri, mimeType: r.mimeType, text: r.text }] };
    }
    return { contents: [{ uri: rawUri, mimeType: r.mimeType, blob: r.blobBase64 ?? "" }] };
  } catch (err) {
    if (err instanceof McpError) throw err;
    if (err instanceof AppError) {
      if (err.code === "forbidden") forbidden(err.message);
      throw new McpError(ErrorCode.InvalidParams, `${err.code}: ${err.message}`);
    }
    throw new McpError(
      ErrorCode.InternalError,
      err instanceof Error ? err.message : String(err),
    );
  }
}
