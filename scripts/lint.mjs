#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const errors = [];
const warnings = [];

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".tmp")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

const required = [
  "package.json",
  "tsconfig.json",
  "vitest.config.ts",
  "README.md",
  "LICENSE",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "CHANGELOG.md",
  "docs/architecture.md",
  "docs/input-contract.md",
  "docs/security-threat-model.md",
  "docs/quickstart.md",
  ".github/workflows/ci.yml",
  "fixtures/sample-manifest.yaml",
];
for (const rel of required) {
  if (!fs.existsSync(path.join(root, rel))) errors.push(`missing required file: ${rel}`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
if (pkg.type !== "module") errors.push("package.json must be ESM (type=module)");
if (!pkg.engines || !String(pkg.engines.node).includes("24")) errors.push("package.json engines.node must target Node 24 LTS");
if (!pkg.bin || !pkg.bin["gameplay-qa"]) errors.push("package.json must expose the gameplay-qa bin");
for (const script of ["build", "typecheck", "test", "lint", "soak", "license-check"]) {
  if (!pkg.scripts || !pkg.scripts[script]) errors.push(`package.json missing script: ${script}`);
}
if (!pkg.license || pkg.license !== "Apache-2.0") errors.push("package.json license must be Apache-2.0");

const srcFiles = walk(path.join(root, "src"), [".ts", ".js"]);
const fixtureFiles = walk(path.join(root, "fixtures"), [".js", ".html", ".css", ".json", ".yaml"]);

const forbiddenSrc = [
  { re: /\bconsole\.log\s*\(/, msg: "console.log in src (use stderr/stdout explicitly)" },
  { re: /\beval\s*\(/, msg: "eval() in src" },
  { re: /\bnew\s+Function\s*\(/, msg: "new Function() in src" },
  { re: /\bchild_process\b/, msg: "child_process import in src" },
  { re: /\bTODO\b|\bFIXME\b/, msg: "TODO/FIXME marker in src" },
  { re: /debugger;/, msg: "debugger statement in src" },
  { re: /file:\/\//, msg: "file:// usage in src" },
];

function isComment(line) {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
}

// Only these vetted adapters may spawn local CLIs (OMP / Pi analysis agents).
const allowedProcessFiles = new Set([
  "src/policies/providers/omp-rpc.ts",
  "src/policies/providers/omp-decision.ts",
  "src/ui/server.ts",
]);
for (const file of srcFiles) {
  const rel = path.relative(root, file).replace(/\\/g, "/");
  const lines = fs.readFileSync(file, "utf-8").split("\n");
  lines.forEach((line, idx) => {
    if (isComment(line)) return;
    for (const rule of forbiddenSrc) {
      if (rule.msg === "child_process import in src" && allowedProcessFiles.has(rel)) continue;
      if (rule.re.test(line)) errors.push(`${rel}:${idx + 1}: ${rule.msg}`);
    }
  });
}

const forbiddenFixture = [
  { re: /\beval\s*\(/, msg: "eval() in fixture" },
  { re: /\bnew\s+Function\s*\(/, msg: "new Function() in fixture" },
  { re: /\balert\s*\(/, msg: "alert() in fixture" },
  { re: /\bconfirm\s*\(/, msg: "confirm() in fixture" },
  { re: /\bprompt\s*\(/, msg: "prompt() in fixture" },
  { re: /<script[^>]+src=["']https?:\/\//i, msg: "external script in fixture" },
  { re: /<link[^>]+href=["']https?:\/\//i, msg: "external stylesheet in fixture" },
];
for (const file of fixtureFiles) {
  const rel = path.relative(root, file).replace(/\\/g, "/");
  if (rel.endsWith(".json") || rel.endsWith(".yaml")) continue;
  const text = fs.readFileSync(file, "utf-8");
  for (const rule of forbiddenFixture) {
    if (rule.re.test(text)) errors.push(`${rel}: ${rule.msg}`);
  }
}

const secretPatterns = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9]{20,}/,
  /\bghp_[A-Za-z0-9]{30,}/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
];
const scanFiles = [
  ...walk(path.join(root, "src"), [".ts", ".js", ".json"]),
  ...walk(path.join(root, "docs"), [".md", ".json"]),
  ...walk(path.join(root, "fixtures"), [".js", ".html", ".css", ".json", ".yaml"]),
  ...walk(path.join(root, "scripts"), [".mjs", ".ts"]),
  ...walk(path.join(root, "tests"), [".ts"]),
  path.join(root, "README.md"),
  path.join(root, "SECURITY.md"),
  path.join(root, "CHANGELOG.md"),
];
for (const file of scanFiles) {
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, "utf-8");
  const rel = path.relative(root, file).replace(/\\/g, "/");
  for (const re of secretPatterns) {
    if (re.test(text)) errors.push(`${rel}: possible secret matched ${re}`);
  }
}

// README must not make unmeasured claims.
const readme = fs.existsSync(path.join(root, "README.md"))
  ? fs.readFileSync(path.join(root, "README.md"), "utf-8")
  : "";
for (const banned of ["insan gibi oynar", "1000 oyun", "plays like a human", "supports 1000 games"]) {
  if (readme.toLowerCase().includes(banned.toLowerCase())) {
    errors.push(`README contains unmeasured claim: ${banned}`);
  }
}

if (errors.length > 0) {
  for (const e of errors) process.stderr.write(`lint error: ${e}\n`);
  process.exit(1);
}
process.stdout.write(
  `lint ok: ${srcFiles.length} src files, ${fixtureFiles.length} fixture files, ${scanFiles.length} secret-scanned files${warnings.length ? `, ${warnings.length} warnings` : ""}\n`,
);
