import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../../src/util/atomic-file.js";
import { removeDir, tempDir } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

describe("atomic artifact writes", () => {
  it("writes via temp+rename and leaves no temp files", () => {
    const dir = tempDir("gqa-atomic-");
    dirs.push(dir);
    const target = path.join(dir, "artifacts", "shot.png");
    writeFileAtomic(target, Buffer.from("first"));
    writeFileAtomic(target, Buffer.from("second"));
    expect(fs.readFileSync(target, "utf-8")).toBe("second");
    expect(fs.readdirSync(path.dirname(target))).toEqual(["shot.png"]);
  });

  it("keeps the previous file intact when the write fails", () => {
    const dir = tempDir("gqa-atomic-");
    dirs.push(dir);
    const target = path.join(dir, "report.md");
    writeFileAtomic(target, "good");
    expect(() => writeFileAtomic(target, { bad: true } as unknown as string)).toThrow();
    expect(fs.readFileSync(target, "utf-8")).toBe("good");
    expect(fs.readdirSync(dir)).toEqual(["report.md"]);
  });
});
