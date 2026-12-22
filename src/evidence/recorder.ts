import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { TimelineEvent, TimelineEventInput } from "../contracts/timeline.js";
import { writeFileAtomic } from "../util/atomic-file.js";

export interface FinalizedTimeline {
  relPath: string;
  absPath: string;
  bytes: number;
  sha256: string;
  eventCount: number;
}

/**
 * Append-only JSONL timeline. Monotonic tMs and seq; gzipped on finalize.
 */
export class TimelineRecorder {
  private fd: number | null = null;
  private seq = 0;
  private readonly startMono = performance.now();
  private lastTMs = 0;
  readonly filePath: string;

  constructor(
    private readonly runId: string,
    private readonly runDir: string,
  ) {
    fs.mkdirSync(runDir, { recursive: true });
    this.filePath = path.join(runDir, "timeline.jsonl");
    this.fd = fs.openSync(this.filePath, "a");
  }

  append(input: TimelineEventInput): TimelineEvent {
    if (this.fd === null) throw new Error("Timeline recorder already finalized");
    const tMs = Math.max(this.lastTMs, Math.max(0, Math.round(performance.now() - this.startMono)));
    this.lastTMs = tMs;
    const event = {
      schemaVersion: 1,
      runId: this.runId,
      seq: this.seq++,
      tMs,
      utc: new Date().toISOString(),
      ...input,
    } as TimelineEvent;
    fs.writeSync(this.fd, `${JSON.stringify(event)}\n`);
    return event;
  }

  get eventCount(): number {
    return this.seq;
  }

  get lastSeq(): number {
    return this.seq - 1;
  }

  finalize(): FinalizedTimeline {
    if (this.fd !== null) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
    const raw = fs.existsSync(this.filePath) ? fs.readFileSync(this.filePath) : Buffer.alloc(0);
    const gz = zlib.gzipSync(raw);
    const gzAbs = path.join(this.runDir, "timeline.jsonl.gz");
    writeFileAtomic(gzAbs, gz);
    if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
    return {
      relPath: "timeline.jsonl.gz",
      absPath: gzAbs,
      bytes: gz.byteLength,
      sha256: crypto.createHash("sha256").update(gz).digest("hex"),
      eventCount: this.seq,
    };
  }

  close(): void {
    if (this.fd !== null) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
  }
}

export function readTimelineEvents(filePath: string): TimelineEvent[] {
  const raw = filePath.endsWith(".gz")
    ? zlib.gunzipSync(fs.readFileSync(filePath)).toString("utf-8")
    : fs.readFileSync(filePath, "utf-8");
  return raw
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as TimelineEvent);
}

/**
 * Lenient reader for live UI polling: tolerates a partially written trailing
 * line or a file that disappears during finalization (raw -> gz).
 */
export function readTimelineEventsLenient(filePath: string): TimelineEvent[] {
  let raw: string;
  try {
    raw = filePath.endsWith(".gz")
      ? zlib.gunzipSync(fs.readFileSync(filePath)).toString("utf-8")
      : fs.readFileSync(filePath, "utf-8");
  } catch {
    return [];
  }
  const out: TimelineEvent[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      out.push(JSON.parse(line) as TimelineEvent);
    } catch {
      /* partial line while the worker is writing */
    }
  }
  return out;
}
