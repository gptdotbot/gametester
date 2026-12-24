import fs from "node:fs";
import path from "node:path";
import { redactText } from "../../security/redaction.js";

function sanitize(value: unknown, credential?: string): unknown {
  if (typeof value === "string") {
    const safe = credential ? value.split(credential).join("[REDACTED]") : value;
    return redactText(safe.replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]+/gi, "[image omitted]"));
  }
  if (Array.isArray(value)) return value.map(item => sanitize(item, credential));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.type === "image_url") return { type: "image_url", image_url: "[image omitted]" };
    return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, sanitize(item, credential)]));
  }
  return value;
}

/** Local, opt-in diagnostics; never part of a run export. */
export function appendLlmDebugLog(entry: Record<string, unknown>, credential?: string): void {
  const file = process.env["GQA_DEBUG_LLM_FILE"] || (process.env["GQA_DEBUG_LLM"] === "1"
    ? path.join(process.cwd(), ".gameplay-qa", "debug", "llm-calls.jsonl") : "");
  if (!file) return;
  let fd: number | undefined;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT |
      (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    if (!fs.fstatSync(fd).isFile()) return;
    if (process.platform !== "win32") fs.fchmodSync(fd, 0o600);
    fs.appendFileSync(fd, JSON.stringify(sanitize(entry, credential)) + "\n", "utf8");
  } catch {
    // A diagnostic must never interrupt gameplay.
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* Best effort. */ } }
  }
}
