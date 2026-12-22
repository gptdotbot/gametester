#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const outFile = path.resolve("docs", "sbom.cdx.json");
const result = spawnSync("npm", ["sbom", "--omit=dev", "--sbom-format=cyclonedx"], {
  shell: true,
  encoding: "utf-8",
  maxBuffer: 64 * 1024 * 1024,
});
if (result.status !== 0) {
  process.stderr.write(result.stderr || "npm sbom failed\n");
  process.exit(result.status ?? 1);
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, result.stdout);
process.stdout.write(`SBOM written: ${outFile} (${result.stdout.length} bytes)\n`);
