import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TimelineEventSchema } from "../../src/contracts/timeline.js";
import { TimelineRecorder, readTimelineEvents } from "../../src/evidence/recorder.js";
import { removeDir, tempDir } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

describe("timeline recorder", () => {
  it("writes append-only JSONL with monotonic seq/tMs and gzips on finalize", () => {
    const dir = tempDir("gqa-timeline-");
    dirs.push(dir);
    const rec = new TimelineRecorder("run_abcd1234", dir);
    const e0 = rec.append({
      type: "run.started",
      mode: "replay",
      profileId: "desktop",
      targetId: "t",
      scenarioId: "s",
      presetId: "default",
    });
    const e1 = rec.append({
      type: "observation.captured",
      observationId: "obs_000001",
      artifactId: null,
      viewportCss: { width: 1440, height: 900 },
      imagePixels: { width: 1440, height: 900 },
    });
    const e2 = rec.append({
      type: "action.intent",
      actionId: "act_0001",
      input: { kind: "tap", at: { x: 0.5, y: 0.5 } },
      policySource: "replay",
    });
    const e3 = rec.append({
      type: "action.result",
      actionId: "act_0001",
      dispatched: true,
      observationBefore: "obs_000001",
      observationAfter: "obs_000002",
      postcondition: { ok: true, detail: "ok" },
    });
    const e4 = rec.append({
      type: "run.stopped",
      state: "completed",
      verdict: "passed",
      stopReason: "goal_completed",
    });
    expect([e0.seq, e1.seq, e2.seq, e3.seq, e4.seq]).toEqual([0, 1, 2, 3, 4]);
    for (let i = 1; i < 5; i++) {
      const prev = [e0, e1, e2, e3, e4][i - 1]!;
      const cur = [e0, e1, e2, e3, e4][i]!;
      expect(cur.tMs).toBeGreaterThanOrEqual(prev.tMs);
    }
    for (const ev of [e0, e1, e2, e3, e4]) {
      expect(TimelineEventSchema.safeParse(ev).success).toBe(true);
    }
    const rawPath = path.join(dir, "timeline.jsonl");
    expect(fs.existsSync(rawPath)).toBe(true);
    const lines = fs.readFileSync(rawPath, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(5);

    const finalized = rec.finalize();
    expect(finalized.relPath).toBe("timeline.jsonl.gz");
    expect(fs.existsSync(rawPath)).toBe(false);
    expect(fs.existsSync(finalized.absPath)).toBe(true);
    expect(finalized.eventCount).toBe(5);
    const events = readTimelineEvents(finalized.absPath);
    expect(events).toHaveLength(5);
    expect(events[4]!.type).toBe("run.stopped");
  });

  it("rejects appends after finalize", () => {
    const dir = tempDir("gqa-timeline-");
    dirs.push(dir);
    const rec = new TimelineRecorder("run_abcd1234", dir);
    rec.finalize();
    expect(() =>
      rec.append({ type: "run.stopped", state: "completed", verdict: "passed", stopReason: "goal_completed" }),
    ).toThrow();
  });
});
