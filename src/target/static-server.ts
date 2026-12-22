import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PathSecurityError, isInsideRoot, safeJoin } from "../security/paths.js";

export interface BuildFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface BuildManifest {
  root: string;
  files: BuildFile[];
  digest: string;
  fileCount: number;
  totalBytes: number;
}

export interface StaticServerHandle {
  url: string;
  port: number;
  root: string;
  buildManifest: BuildManifest;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
};

export function computeBuildManifest(rootDir: string): BuildManifest {
  const root = fs.realpathSync(rootDir);
  const files: BuildFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") && entry.name !== ".well-known") continue;
      const full = path.join(dir, entry.name);
      const lstat = fs.lstatSync(full);
      if (lstat.isSymbolicLink()) {
        const real = fs.realpathSync(full);
        if (!isInsideRoot(root, real)) {
          // Escaping symlinks are never part of the build manifest; the
          // request handler also rejects them with 403.
          continue;
        }
        const st = fs.statSync(real);
        if (st.isFile()) files.push(hashFile(root, real));
        continue;
      }
      if (lstat.isDirectory()) {
        walk(full);
      } else if (lstat.isFile()) {
        files.push(hashFile(root, full));
      }
    }
  };
  walk(root);
  files.sort((a, b) => a.path.localeCompare(b.path));
  const digest = crypto
    .createHash("sha256")
    .update(files.map((f) => `${f.path}:${f.sha256}`).join("\n"))
    .digest("hex");
  return {
    root,
    files,
    digest,
    fileCount: files.length,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
  };
}

function hashFile(root: string, full: string): BuildFile {
  const data = fs.readFileSync(full);
  return {
    path: path.relative(root, full).replace(/\\/g, "/"),
    bytes: data.byteLength,
    sha256: crypto.createHash("sha256").update(data).digest("hex"),
  };
}

/**
 * Ephemeral loopback static file server with lexical + realpath containment
 * checks. Never uses file://.
 */
export async function startStaticServer(
  rootDir: string,
  options: { entry?: string; host?: string } = {},
): Promise<StaticServerHandle> {
  const entry = (options.entry ?? "index.html").replace(/^\/+/, "");
  const root = fs.realpathSync(rootDir);
  if (!fs.statSync(root).isDirectory()) throw new Error(`Not a directory: ${rootDir}`);
  const buildManifest = computeBuildManifest(root);

  const server = http.createServer((req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain" });
        res.end("Method Not Allowed");
        return;
      }
      const rawUrl = req.url ?? "/";
      const qIndex = rawUrl.indexOf("?");
      const rawPath = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad Request");
        return;
      }
      if (decoded.includes("\0") || /[\u0000-\u001f\u007f]/.test(decoded) || decoded.includes("\\")) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad Request");
        return;
      }
      let rel = decoded.replace(/^\/+/, "");
      if (rel === "" || rel.endsWith("/")) rel += entry;
      const segments = rel.split("/");
      if (segments.some((s) => s === ".." || s === "." || (s.startsWith(".") && s !== ".well-known"))) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden");
        return;
      }

      let candidate: string;
      try {
        candidate = safeJoin(root, rel);
      } catch {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden");
        return;
      }

      let real: string;
      try {
        real = fs.realpathSync(candidate);
      } catch {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      if (!isInsideRoot(root, real)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden");
        return;
      }
      const stat = fs.statSync(real);
      if (!stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      const ext = path.extname(real).toLowerCase();
      const mime = MIME_TYPES[ext] ?? "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": mime,
        "Content-Length": stat.size,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      fs.createReadStream(real).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Internal Server Error");
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, options.host ?? "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Static server failed to bind");
  }
  const port = addr.port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    root,
    buildManifest,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
