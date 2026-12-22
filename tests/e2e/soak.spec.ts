import { spawn } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "../helpers.js";

function runSoak(args: string[], timeoutMs = 60000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "scripts", "soak.ts"), ...args], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf-8");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf-8");
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`soak timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

describe("short soak", () => {
  it("runs repeated fixture playtests within memory and disk bounds", async () => {
    const result = await runSoak([
      "--duration-ms",
      "2500",
      "--max-runs",
      "3",
      "--scenario",
      "dom-menu-smoke",
      "--max-rss-mb",
      "1024",
    ]);
    expect(result.code, result.stderr).toBe(0);
    const summary = JSON.parse(result.stdout) as {
      runs: number;
      failures: number;
      allTerminal: boolean;
      rssWithinLimit: boolean;
      artifactWithinLimit: boolean;
      maxRssMb: number;
      maxArtifactBytesPerRun: number;
    };
    expect(summary.runs).toBeGreaterThanOrEqual(2);
    expect(summary.failures).toBe(0);
    expect(summary.allTerminal).toBe(true);
    expect(summary.rssWithinLimit).toBe(true);
    expect(summary.artifactWithinLimit).toBe(true);
    expect(summary.maxRssMb).toBeLessThan(1024);
    expect(summary.maxArtifactBytesPerRun).toBeLessThan(27_000_000);
  }, 60000);
});
