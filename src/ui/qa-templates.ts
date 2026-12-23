import fs from "node:fs";
import path from "node:path";

export interface QaTemplate {
  id: string;
  filename: string;
  title: string;
  persona: string;
  goal: string;
}

function extractTitle(markdown: string, fallback: string): string {
  const match = /^#\s+(.+)$/m.exec(markdown);
  return match ? match[1]!.trim() : fallback;
}

function extractSection(markdown: string, headingPattern: RegExp, preserveMarkdown = false): string {
  const lines = markdown.split(/\r?\n/);
  let inSection = false;
  const out: string[] = [];
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (inSection) break;
      inSection = headingPattern.test(line);
      continue;
    }
    if (!inSection) continue;
    if (preserveMarkdown) {
      out.push(line.replace(/^>\s?/, ""));
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      if (out.length > 0) break;
      continue;
    }
    if (trimmed.startsWith(">")) out.push(trimmed.replace(/^>\s?/, ""));
    else if (!trimmed.startsWith("-") && !trimmed.startsWith("#")) out.push(trimmed);
  }
  if (preserveMarkdown) return out.join("\n").trim();
  return out.join(" ").replace(/\s+/g, " ").trim();
}

function extractBlockquote(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^>\s?/.test(lines[i]!.trim())) {
      start = i;
      break;
    }
  }
  if (start < 0) return "";
  const out: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed.startsWith(">")) break;
    out.push(trimmed.replace(/^>\s?/, ""));
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

/** Load the docs/qa-templates markdown library into selectable templates. */
export function loadQaTemplates(
  rootDir = path.resolve(import.meta.dirname, "../../docs/qa-templates"),
): QaTemplate[] {
  let files: string[];
  try {
    files = fs.readdirSync(rootDir).filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md").sort();
  } catch {
    return [];
  }
  const templates: QaTemplate[] = [];
  for (const filename of files) {
    try {
      const markdown = fs.readFileSync(path.join(rootDir, filename), "utf-8");
      const id = filename.replace(/\.md$/i, "");
      const title = extractTitle(markdown, id);
      const goal =
        extractSection(markdown, /goal\s+prompt/i, true) ||
        extractSection(markdown, /goal/i, true) ||
        extractBlockquote(markdown);
      if (!goal) continue;
      const persona =
        extractSection(markdown, /persona/i) ||
        extractSection(markdown, /amaç|purpose/i);
      templates.push({ id, filename, title, persona, goal: goal.slice(0, 16_000) });
    } catch {
      /* skip unreadable template */
    }
  }
  return templates;
}
