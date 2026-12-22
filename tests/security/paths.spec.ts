import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PathSecurityError,
  assertValidArtifactId,
  assertValidRunId,
  safeJoin,
  safeRealPath,
} from "../../src/security/paths.js";
import { isAllowedDeliveryRelPath } from "../../src/security/policy.js";
import { removeDir, tempDir } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

describe("safe path handling", () => {
  it("joins safe relative paths inside the root", () => {
    const root = tempDir("gqa-paths-");
    dirs.push(root);
    const joined = safeJoin(root, "artifacts/obs_000001_thumb.jpg");
    expect(joined.startsWith(path.resolve(root))).toBe(true);
  });

  it("rejects traversal, absolute paths, drive letters and NUL bytes", () => {
    const root = tempDir("gqa-paths-");
    dirs.push(root);
    for (const bad of [
      "../outside.txt",
      "artifacts/../../outside.txt",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      "a\0b",
      "..\\outside",
      "",
      // encoded traversal and separators
      "%2e%2e/outside.txt",
      "artifacts/%2e%2e%2foutside.txt",
      "artifacts%5c..%5coutside.txt",
      "%252e%252e/outside.txt",
      // UNC / network shares and device-style paths
      "\\\\server\\share\\secret.txt",
      "//server/share/secret.txt",
      "\\\\?\\C:\\Windows\\win.ini",
      // NTFS alternate data stream / colon anywhere
      "artifacts/file.txt:secret",
      // control characters
      "a\u0007b",
      "a\nb",
    ]) {
      expect(() => safeJoin(root, bad), bad).toThrow(PathSecurityError);
    }
  });

  it("treats drive-letter case consistently on Windows", () => {
    const root = tempDir("gqa-paths-");
    dirs.push(root);
    const joined = safeJoin(root, "sub/file.txt");
    expect(joined.startsWith(path.resolve(root))).toBe(true);
    if (process.platform === "win32") {
      const lowerDrive = root.replace(/^[A-Z]:/, (m) => m.toLowerCase());
      expect(() => safeJoin(lowerDrive, "sub/file.txt")).not.toThrow();
    }
  });

  it("blocks directory symlink/junction escapes via realpath containment", () => {
    const root = tempDir("gqa-paths-");
    const outside = tempDir("gqa-outside-");
    dirs.push(root, outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "top secret");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    try {
      fs.symlinkSync(outside, path.join(root, "linked"), linkType);
    } catch {
      return; // junction/symlink creation unavailable
    }
    expect(() => safeRealPath(root, "linked/secret.txt")).toThrow(PathSecurityError);
  });

  it("blocks symlink escapes via realpath containment", () => {
    const root = tempDir("gqa-paths-");
    const outside = tempDir("gqa-outside-");
    dirs.push(root, outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "top secret");
    try {
      fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt"), "file");
    } catch {
      // Symlink creation can require privileges on Windows; lexical tests still cover traversal.
      return;
    }
    expect(() => safeRealPath(root, "link.txt")).toThrow(PathSecurityError);
  });

  it("validates id formats", () => {
    expect(() => assertValidRunId("run_abcd1234")).not.toThrow();
    expect(() => assertValidRunId("../etc")).toThrow(PathSecurityError);
    expect(() => assertValidArtifactId("art_abcd1234")).not.toThrow();
    expect(() => assertValidArtifactId("art_../../x")).toThrow(PathSecurityError);
  });
});

describe("delivery allowlist", () => {
  it("allows only report artifacts and excludes storage state/secrets/databases", () => {
    expect(isAllowedDeliveryRelPath("report.md")).toBe(true);
    expect(isAllowedDeliveryRelPath("findings.json")).toBe(true);
    expect(isAllowedDeliveryRelPath("timeline.jsonl.gz")).toBe(true);
    expect(isAllowedDeliveryRelPath("artifacts/obs_000001_thumb.jpg")).toBe(true);
    expect(isAllowedDeliveryRelPath("storageState.json")).toBe(false);
    expect(isAllowedDeliveryRelPath("artifacts/storageState.json")).toBe(false);
    expect(isAllowedDeliveryRelPath("secrets.txt")).toBe(false);
    expect(isAllowedDeliveryRelPath("qa.sqlite")).toBe(false);
    expect(isAllowedDeliveryRelPath("../report.md")).toBe(false);
    expect(isAllowedDeliveryRelPath("artifacts/../report.md")).toBe(false);
  });
});
