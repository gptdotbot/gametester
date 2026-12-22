#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
const allowed = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Unlicense",
  "CC0-1.0",
  "BlueOak-1.0.0",
  "Zlib",
  "WTFPL",
  "Python-2.0",
  "MPL-2.0",
  "Artistic-2.0",
]);

const seen = new Map();
function readLicense(pkgDir) {
  const p = path.join(pkgDir, "package.json");
  if (!fs.existsSync(p)) return null;
  const data = JSON.parse(fs.readFileSync(p, "utf-8"));
  let lic = data.license;
  if (lic && typeof lic === "object") lic = lic.type;
  if (!lic && Array.isArray(data.licenses)) lic = data.licenses.map((l) => l.type).join(" OR ");
  return { name: data.name, version: data.version, license: lic || "UNKNOWN", deps: data.dependencies || {} };
}

const queue = [];
for (const dep of Object.keys(pkg.dependencies || {})) queue.push(dep);
while (queue.length > 0) {
  const name = queue.shift();
  if (seen.has(name)) continue;
  const dir = path.join(root, "node_modules", ...name.split("/"));
  if (!fs.existsSync(dir)) continue;
  const info = readLicense(dir);
  if (!info) continue;
  seen.set(name, info);
  for (const dep of Object.keys(info.deps)) queue.push(dep);
}

const counts = {};
const disallowed = [];
for (const [name, info] of [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const lic = String(info.license);
  counts[lic] = (counts[lic] || 0) + 1;
  if (!allowed.has(lic)) disallowed.push(`${name}@${info.version}: ${lic}`);
}

const summary = {
  productionDependenciesChecked: seen.size,
  licenseCounts: counts,
  disallowed,
};
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
if (disallowed.length > 0) {
  process.stderr.write(`disallowed licenses found:\n${disallowed.join("\n")}\n`);
  process.exit(1);
}
