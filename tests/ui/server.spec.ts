import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PlaytestService } from "../../src/runner/service.js";
import { startUiServer, type UiServerHandle } from "../../src/ui/server.js";
import { writeFileAtomic } from "../../src/util/atomic-file.js";
import {
  registerSample,
  removeDir,
  runCli,
  spawnCli,
  tempDir,
  waitForCondition,
} from "../helpers.js";

let dataDir: string;
let service: PlaytestService;
let server: UiServerHandle;

beforeEach(async () => {
  dataDir = tempDir("gqa-ui-");
  service = new PlaytestService({ dataDir });
  registerSample(service);
  server = await startUiServer({ service, port: 0, pollMs: 100 });
});

afterEach(async () => {
  await server.close().catch(() => {});
  service.close();
  removeDir(dataDir);
});

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function rawRequest(
  port: number,
  rawPath: string,
  options: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {},
): Promise<RawResponse> {
  const { promise, resolve, reject } = Promise.withResolvers<RawResponse>();
  const req = http.request(
    {
      host: "127.0.0.1",
      port,
      path: rawPath,
      method: options.method ?? "GET",
      headers: options.headers,
    },
    (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("end", () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    },
  );
  req.on("error", reject);
  if (options.body !== undefined) req.write(options.body);
  req.end();
  return promise;
}

function seedCompletedRun(): { runId: string; artifactId: string; image: Buffer } {
  const started = service.startRun({ projectId: "fixtures", scenarioId: "dom-menu-smoke" });
  const runId = started.run.runId;
  const claimed = service.store.claimNextRun("ui-test-worker", 60000)!;
  const fence = { owner: "ui-test-worker", generation: claimed.leaseGeneration };
  service.store.updateRun(runId, { state: "running", startedAt: new Date().toISOString() }, fence);
  const runDir = service.runDir(runId);
  fs.mkdirSync(path.join(runDir, "artifacts"), { recursive: true });
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const relPath = "artifacts/obs_000001_full.png";
  writeFileAtomic(path.join(runDir, relPath), image);
  const artifact = service.store.addArtifact(
    {
      runId,
      kind: "issue_png",
      relPath,
      mime: "image/png",
      bytes: image.byteLength,
      sha256: "a".repeat(64),
    },
    fence,
  );
  service.store.addFinding(
    {
      findingId: "fnd_ui0001",
      runId,
      class: "confirmed",
      severity: "P1",
      confidence: "high",
      category: "ux",
      title: "UI test finding",
      description: "finding description",
      evidenceIds: ["obs_000001"],
      createdAt: new Date().toISOString(),
    },
    fence,
  );
  service.store.updateRun(runId, { state: "collecting" }, fence);
  service.store.updateRun(
    runId,
    {
      state: "completed",
      verdict: "failed",
      stopReason: "goal_completed",
      finishedAt: new Date().toISOString(),
      elapsedWallMs: 1234,
      actionsCount: 3,
    },
    fence,
  );
  return { runId, artifactId: artifact.artifactId, image };
}

describe("local Web UI server", () => {
  it("serves the UI assets with strict security headers", async () => {
    const html = await fetch(`${server.url}/`);
    expect(html.status).toBe(200);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(html.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(html.headers.get("x-content-type-options")).toBe("nosniff");
    expect(html.headers.get("x-frame-options")).toBe("DENY");
    expect(await html.text()).toContain("Gameplay QA");
    const js = await fetch(`${server.url}/app.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("text/javascript");
    const css = await fetch(`${server.url}/style.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    const health = await fetch(`${server.url}/api/health`);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as { ok: boolean; version: string; workerAvailable: boolean };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.workerAvailable).toBe(false);
  });

  it("refuses non-loopback bind addresses", async () => {
    await expect(startUiServer({ service, host: "0.0.0.0", port: 0 })).rejects.toThrow(/127\.0\.0\.1/);
    await expect(startUiServer({ service, host: "::", port: 0 })).rejects.toThrow(/127\.0\.0\.1/);
    await expect(startUiServer({ service, host: "192.168.1.10", port: 0 })).rejects.toThrow(/127\.0\.0\.1/);
  });

  it("validates Host, Origin, Sec-Fetch-Site and Content-Type on mutations", async () => {
    const badHost = await rawRequest(server.port, "/api/health", { headers: { Host: "evil.example" } });
    expect(badHost.status).toBe(403);

    const badOrigin = await rawRequest(server.port, "/api/runs", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${server.port}`,
        Origin: "http://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ projectId: "fixtures", scenarioId: "dom-menu-smoke" }),
    });
    expect(badOrigin.status).toBe(403);

    const crossSite = await rawRequest(server.port, "/api/runs", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${server.port}`,
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ projectId: "fixtures", scenarioId: "dom-menu-smoke" }),
    });
    expect(crossSite.status).toBe(403);

    const wrongType = await rawRequest(server.port, "/api/runs", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${server.port}`,
        Origin: `http://127.0.0.1:${server.port}`,
        "Content-Type": "text/plain",
      },
      body: JSON.stringify({ projectId: "fixtures", scenarioId: "dom-menu-smoke" }),
    });
    expect(wrongType.status).toBe(415);

    const ok = await rawRequest(server.port, "/api/runs", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${server.port}`,
        Origin: `http://127.0.0.1:${server.port}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ projectId: "fixtures", scenarioId: "dom-menu-smoke" }),
    });
    expect(ok.status).toBe(201);
  });

  it("rejects JSON bodies over the size limit", async () => {
    const huge = JSON.stringify({
      projectId: "fixtures",
      scenarioId: "dom-menu-smoke",
      padding: "x".repeat(70 * 1024),
    });
    const res = await rawRequest(server.port, "/api/runs", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${server.port}`,
        Origin: `http://127.0.0.1:${server.port}`,
        "Content-Type": "application/json",
      },
      body: huge,
    });
    expect(res.status).toBe(413);
    const parsed = JSON.parse(res.body.toString("utf-8")) as { error: string };
    expect(parsed.error).toBe("payload_too_large");
  });

  it("starts, lists, deduplicates and cancels queued runs", async () => {
    const projects = await fetch(`${server.url}/api/projects`).then((r) => r.json()) as {
      projects: Array<{ projectId: string }>;
    };
    expect(projects.projects.some((p) => p.projectId === "fixtures")).toBe(true);
    const described = await fetch(`${server.url}/api/projects/fixtures`).then((r) => r.json()) as {
      scenarios: unknown[];
    };
    expect(described.scenarios.length).toBeGreaterThan(0);

    const createBody = JSON.stringify({
      projectId: "fixtures",
      scenarioId: "dom-menu-smoke",
      idempotencyKey: "ui-key-1",
    });
    const created = await fetch(`${server.url}/api/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: createBody,
    });
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { run: { runId: string; state: string }; created: boolean };
    expect(createdJson.created).toBe(true);
    expect(createdJson.run.state).toBe("queued");
    const runId = createdJson.run.runId;

    const duplicate = await fetch(`${server.url}/api/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: createBody,
    });
    expect(duplicate.status).toBe(200);
    const duplicateJson = (await duplicate.json()) as { run: { runId: string }; created: boolean };
    expect(duplicateJson.created).toBe(false);
    expect(duplicateJson.run.runId).toBe(runId);

    const list = await fetch(`${server.url}/api/runs`).then((r) => r.json()) as {
      runs: Array<{ runId: string; findingsCount: number }>;
    };
    expect(list.runs.some((r) => r.runId === runId)).toBe(true);

    const detail = await fetch(`${server.url}/api/runs/${runId}`).then((r) => r.json()) as {
      run: { state: string };
      artifacts: unknown[];
      findingsCount: number;
    };
    expect(detail.run.state).toBe("queued");
    expect(detail.findingsCount).toBe(0);

    // Non-terminal runs cannot be exported yet.
    const pendingArchive = await fetch(`${server.url}/api/runs/${runId}/archive`);
    expect(pendingArchive.status).toBe(409);

    const cancelled = await fetch(`${server.url}/api/runs/${runId}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(cancelled.status).toBe(200);
    const cancelledJson = (await cancelled.json()) as { run: { state: string; verdict: string } };
    expect(cancelledJson.run.state).toBe("cancelled");
    expect(cancelledJson.run.verdict).toBe("partial");
  });

  it("serves findings, registered artifacts, SSE events and the ZIP archive", async () => {
    const { runId, artifactId, image } = seedCompletedRun();

    const findings = await fetch(`${server.url}/api/runs/${runId}/findings`).then((r) => r.json()) as {
      findings: Array<{ findingId: string; title: string }>;
    };
    expect(findings.findings.map((f) => f.findingId)).toContain("fnd_ui0001");
    expect(findings.findings[0]!.title).toBe("UI test finding");

    const artifact = await fetch(`${server.url}/api/runs/${runId}/artifacts/${artifactId}`);
    expect(artifact.status).toBe(200);
    expect(artifact.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await artifact.arrayBuffer()).equals(image)).toBe(true);

    // Unregistered and traversal artifact ids are rejected.
    const unregistered = await fetch(`${server.url}/api/runs/${runId}/artifacts/art_doesnotexist`);
    expect(unregistered.status).toBe(403);
    const traversal = await fetch(`${server.url}/api/runs/${runId}/artifacts/..%2F..%2Fsecret`);
    expect([400, 403, 404]).toContain(traversal.status);

    // SSE stream for a terminal run sends the run snapshot and an end event.
    const controller = new AbortController();
    const sse = await fetch(`${server.url}/api/runs/${runId}/events`, { signal: controller.signal });
    expect(sse.status).toBe(200);
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    const reader = sse.body!.getReader();
    const decoder = new TextDecoder();
    let streamText = "";
    for (let i = 0; i < 50 && !streamText.includes("event: end"); i++) {
      const chunk = await reader.read();
      if (chunk.done) break;
      streamText += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();
    expect(streamText).toContain("event: run");
    expect(streamText).toContain('"state":"completed"');
    expect(streamText).toContain("event: end");

    const archive = await fetch(`${server.url}/api/runs/${runId}/archive`);
    expect(archive.status).toBe(200);
    expect(archive.headers.get("content-type")).toBe("application/zip");
    expect(archive.headers.get("content-disposition")).toContain("attachment");
    const zipBytes = Buffer.from(await archive.arrayBuffer());
    expect(zipBytes.subarray(0, 2).toString("utf-8")).toBe("PK");
    expect(zipBytes.byteLength).toBeGreaterThan(100);
  });

  it("denies reading another run's artifact through a different run id", async () => {
    const first = seedCompletedRun();
    const second = service.startRun({ projectId: "fixtures", scenarioId: "dom-menu-smoke" });
    const cross = await fetch(
      `${server.url}/api/runs/${second.run.runId}/artifacts/${first.artifactId}`,
    );
    expect(cross.status).toBe(403);
    const crossArchive = await fetch(`${server.url}/api/runs/${second.run.runId}/archive`);
    expect(crossArchive.status).toBe(409);
  });

  it("closes cleanly and stops accepting requests", async () => {
    const other = await startUiServer({ dataDir, port: 0 });
    const ok = await fetch(`${other.url}/api/health`);
    expect(ok.status).toBe(200);
    await other.close();
    await expect(fetch(`${other.url}/api/health`)).rejects.toThrow();
  });
});

describe("gameplay-qa ui CLI", () => {
  it("starts on an ephemeral loopback port and serves the UI", async () => {
    const dir = tempDir("gqa-ui-cli-");
    try {
      const child = spawnCli(["--data-dir", dir, "ui", "--port", "0"]);
      let url = "";
      try {
        await waitForCondition(() => {
          const match = /"url":\s*"(http:\/\/127\.0\.0\.1:\d+)"/.exec(child.getStdout());
          if (match) url = match[1]!;
          return url.length > 0;
        }, 20000, "ui server url");
        const res = await fetch(`${url}/`);
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("Gameplay QA");
      } finally {
        child.child.kill();
        await child.exited;
      }
    } finally {
      removeDir(dir);
    }
  }, 30000);

  it("rejects a non-loopback host", async () => {
    const dir = tempDir("gqa-ui-cli-");
    try {
      const res = await runCli(["--data-dir", dir, "ui", "--host", "0.0.0.0", "--port", "0"]);
      expect(res.code).toBe(1);
      expect(res.stderr).toContain("127.0.0.1");
    } finally {
      removeDir(dir);
    }
  }, 30000);
});
