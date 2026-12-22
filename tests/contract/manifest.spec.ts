import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import {
  ManifestValidationError,
  formatManifestForRegistry,
  validateManifestFiles,
  validateManifestObject,
} from "../../src/contracts/manifest.js";
import { FIXTURES_DIR, SAMPLE_MANIFEST, removeDir, tempDir } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

function baseManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    projectId: "demo",
    name: "Demo",
    targets: [{ id: "t1", type: "static-dir", dir: "./game" }],
    scenarios: [{ id: "s1", targetId: "t1", mode: "smoke" }],
    ...overrides,
  };
}

describe("manifest validation", () => {
  it("validates the sample manifest and resolves built-ins", () => {
    const raw = YAML.parse(fs.readFileSync(SAMPLE_MANIFEST, "utf-8")) as unknown;
    const parsed = validateManifestObject(raw);
    expect(parsed.manifest.projectId).toBe("fixtures");
    expect(parsed.targets.has("dom-menu")).toBe(true);
    expect(parsed.scenarios.has("canvas-puzzle-slow-next")).toBe(true);
    expect(parsed.profiles.has("desktop")).toBe(true);
    expect(parsed.profiles.has("mobile-portrait")).toBe(true);
    expect(parsed.profiles.has("mobile-narrow")).toBe(true);
    expect(parsed.presets.has("explore")).toBe(true);
    expect(parsed.presets.has("perf")).toBe(true);
    const fileIssues = validateManifestFiles(parsed.manifest, FIXTURES_DIR);
    expect(fileIssues).toEqual([]);
  });

  it("rejects duplicate ids and dangling references", () => {
    expect(() =>
      validateManifestObject(
        baseManifest({
          targets: [
            { id: "t1", type: "static-dir", dir: "." },
            { id: "t1", type: "static-dir", dir: "." },
          ],
        }),
      ),
    ).toThrow(ManifestValidationError);
    expect(() =>
      validateManifestObject(baseManifest({ scenarios: [{ id: "s1", targetId: "missing", mode: "smoke" }] })),
    ).toThrow(/unknown target/);
    expect(() =>
      validateManifestObject(
        baseManifest({ scenarios: [{ id: "s1", targetId: "t1", mode: "smoke", profile: "nope" }] }),
      ),
    ).toThrow(/unknown profile/);
    expect(() =>
      validateManifestObject(
        baseManifest({ scenarios: [{ id: "s1", targetId: "t1", mode: "smoke", preset: "nope" }] }),
      ),
    ).toThrow(/unknown preset/);
  });

  it("requires route/steps for replay and goal+model budget for explore", () => {
    expect(() =>
      validateManifestObject(baseManifest({ scenarios: [{ id: "s1", targetId: "t1", mode: "replay" }] })),
    ).toThrow(/route file or inline steps/);
    expect(() =>
      validateManifestObject(baseManifest({ scenarios: [{ id: "s1", targetId: "t1", mode: "explore" }] })),
    ).toThrow(/goal/);
    expect(() =>
      validateManifestObject(
        baseManifest({
          scenarios: [{ id: "s1", targetId: "t1", mode: "explore", goal: "win", preset: "default" }],
        }),
      ),
    ).toThrow(/maxModelCalls/);
    const ok = validateManifestObject(
      baseManifest({
        presets: [{ id: "ex", maxModelCalls: 5 }],
        scenarios: [{ id: "s1", targetId: "t1", mode: "explore", goal: "win", preset: "ex" }],
      }),
    );
    expect(ok.scenarios.get("s1")!.mode).toBe("explore");
  });

  it("enforces URL target authorization rules", () => {
    expect(() =>
      validateManifestObject(
        baseManifest({
          targets: [{ id: "t1", type: "local-url", url: "http://example.com:8080/" }],
        }),
      ),
    ).toThrow();
    expect(() =>
      validateManifestObject(
        baseManifest({ targets: [{ id: "t1", type: "local-url", url: "http://127.0.0.1/" }] }),
      ),
    ).toThrow(/explicit port/);
    expect(() =>
      validateManifestObject(
        baseManifest({
          targets: [
            {
              id: "t1",
              type: "https-url",
              url: "https://game.example.com/",
              allowedOrigins: ["https://cdn.example.com"],
            },
          ],
        }),
      ),
    ).toThrow(/allowedOrigins/);
    const ok = validateManifestObject(
      baseManifest({
        targets: [
          {
            id: "t1",
            type: "https-url",
            url: "https://game.example.com/",
            allowedOrigins: ["https://game.example.com"],
          },
        ],
      }),
    );
    expect(ok.targets.get("t1")!.type).toBe("https-url");
  });

  it("validates referenced files and entry containment", () => {
    const dir = tempDir("gqa-manifest-");
    dirs.push(dir);
    fs.mkdirSync(path.join(dir, "game"));
    fs.writeFileSync(path.join(dir, "game", "index.html"), "ok");
    const manifest = validateManifestObject(
      baseManifest({
        scenarios: [{ id: "s1", targetId: "t1", mode: "replay", route: "./routes/missing.json" }],
      }),
    ).manifest;
    const issues = validateManifestFiles(manifest, dir);
    expect(issues.some((i) => i.path.includes("route"))).toBe(true);

    const escapeManifest = validateManifestObject(
      baseManifest({
        targets: [{ id: "t1", type: "static-dir", dir: "./game", entry: "../index.html" }],
      }),
    ).manifest;
    const escapeIssues = validateManifestFiles(escapeManifest, dir);
    expect(escapeIssues.some((i) => i.message.includes("escapes"))).toBe(true);
  });

  it("rejects route files with invalid JSON or schema", () => {
    const dir = tempDir("gqa-manifest-");
    dirs.push(dir);
    fs.mkdirSync(path.join(dir, "game"));
    fs.writeFileSync(path.join(dir, "game", "index.html"), "ok");
    fs.writeFileSync(path.join(dir, "bad.json"), "{not json");
    fs.writeFileSync(path.join(dir, "schema.json"), JSON.stringify({ version: 1, steps: [] }));
    for (const route of ["./bad.json", "./schema.json"]) {
      const manifest = validateManifestObject(
        baseManifest({
          scenarios: [{ id: "s1", targetId: "t1", mode: "replay", route }],
        }),
      ).manifest;
      expect(validateManifestFiles(manifest, dir).length).toBeGreaterThan(0);
    }
  });

  it("normalizes registry paths to absolute", () => {
    const parsed = validateManifestObject(
      baseManifest({
        scenarios: [{ id: "s1", targetId: "t1", mode: "replay", route: "./routes/r.json" }],
      }),
    );
    const reg = formatManifestForRegistry(parsed.manifest, FIXTURES_DIR);
    const t = reg.targets[0]!;
    expect(t.type === "static-dir" ? path.isAbsolute(t.dir) : false).toBe(true);
    expect(path.isAbsolute(reg.scenarios[0]!.route!)).toBe(true);
  });
});
