import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isTerminalState, type Run } from "../src/contracts/run.js";
import { PlaytestService } from "../src/runner/service.js";
import { startWorker, type WorkerHandle, type WorkerOptions } from "../src/runner/worker.js";

export const ROOT = process.cwd();
export const FIXTURES_DIR = path.join(ROOT, "fixtures");
export const SAMPLE_MANIFEST = path.join(FIXTURES_DIR, "sample-manifest.yaml");
export const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
export const CLI_ENTRY = path.join(ROOT, "src", "cli", "index.ts");

export function tempDir(prefix = "gqa-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function registerSample(service: PlaytestService): void {
  service.registerProject(SAMPLE_MANIFEST);
}

export async function waitForTerminal(
  service: PlaytestService,
  runId: string,
  timeoutMs = 90000,
): Promise<Run> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const run = service.getRun(runId);
    if (isTerminalState(run.state)) return run;
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for run ${runId} (state=${run.state})`);
    }
    await sleep(120);
  }
}

export async function waitForCondition(
  check: () => boolean,
  timeoutMs = 20000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (check()) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await sleep(60);
  }
}

export function startTestWorker(dataDir: string, options: WorkerOptions = {}): WorkerHandle {
  return startWorker({
    dataDir,
    pollMs: 80,
    leaseTtlMs: 5000,
    log: () => {},
    ...options,
  });
}

export interface SpawnedCli {
  child: ChildProcess;
  getStdout: () => string;
  getStderr: () => string;
  exited: Promise<number>;
}

export function spawnCli(args: string[], env: Record<string, string> = {}): SpawnedCli {
  const child = spawn(process.execPath, ["--import", "tsx", CLI_ENTRY, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (d: Buffer) => {
    stdout += d.toString("utf-8");
  });
  child.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString("utf-8");
  });
  const exited = new Promise<number>((resolve) => {
    child.on("exit", (code) => resolve(code ?? 1));
  });
  return { child, getStdout: () => stdout, getStderr: () => stderr, exited };
}

export async function runBuiltCli(
  args: string[],
  env: Record<string, string> = {},
  timeoutMs = 30000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = spawn(process.execPath, [path.join(ROOT, "dist", "cli", "index.js"), ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (d: Buffer) => {
    stdout += d.toString("utf-8");
  });
  child.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString("utf-8");
  });
  const exited = new Promise<number>((resolve) => {
    child.on("exit", (code) => resolve(code ?? 1));
  });
  const code = await Promise.race([
    exited,
    sleep(timeoutMs).then(() => {
      child.kill();
      throw new Error(`Built CLI timed out: ${args.join(" ")}`);
    }),
  ]);
  return { code, stdout, stderr };
}

export async function runCli(
  args: string[],
  env: Record<string, string> = {},
  timeoutMs = 30000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const spawned = spawnCli(args, env);
  const code = await Promise.race([
    spawned.exited,
    sleep(timeoutMs).then(() => {
      spawned.child.kill();
      throw new Error(`CLI timed out: ${args.join(" ")}`);
    }),
  ]);
  return { code, stdout: spawned.getStdout(), stderr: spawned.getStderr() };
}

export function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

/** Parse ZIP central directory entry names (no external unzip dependency). */
export function readZipEntryNames(buf: Buffer): string[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("EOCD not found");
  const total = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error("bad central header");
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    names.push(buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf-8"));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}
