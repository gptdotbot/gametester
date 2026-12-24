import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { appendLlmDebugLog } from "../../src/policies/providers/debug-log.js";
import { tempDir, removeDir } from "../helpers.js";

it("writes local diagnostics only on explicit opt-in, without images or credentials", () => {
  const dir = tempDir("gqa-debug-log-");
  const file = path.join(dir, "calls.jsonl");
  const key = "local-fixture-key";
  const input = {
    baseUrl: "http://127.0.0.1:9/v1",
    messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
      { type: "text", text: "Test prompt" }] }],
    rawResponse: "fixture says " + key + " data:image/png;base64,BBBB",
  };
  try {
    vi.stubEnv("GQA_DEBUG_LLM", "");
    vi.stubEnv("GQA_DEBUG_LLM_FILE", "");
    appendLlmDebugLog(input, key);
    expect(fs.existsSync(file)).toBe(false);
    vi.stubEnv("GQA_DEBUG_LLM_FILE", file);
    appendLlmDebugLog(input, key);
    const raw = fs.readFileSync(file, "utf8");
    expect(raw).toContain("Test prompt");
    expect(raw).toContain("[image omitted]");
    expect(raw).toContain("[REDACTED]");
    expect(raw).not.toContain(key);
    expect(raw).not.toContain("AAAA");
    expect(raw).not.toContain("BBBB");
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  } finally {
    vi.unstubAllEnvs();
    removeDir(dir);
  }
});
