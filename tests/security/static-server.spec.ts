import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startStaticServer } from "../../src/target/static-server.js";
import { removeDir, tempDir } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

function rawRequest(port: number, rawPath: string, method = "GET"): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method }, (res) => {
      let body = "";
      res.on("data", (d: Buffer) => {
        body += d.toString("utf-8");
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("static-dir ephemeral server", () => {
  it("serves the entry and files with no-store headers and build manifest digest", async () => {
    const root = tempDir("gqa-static-");
    dirs.push(root);
    fs.writeFileSync(path.join(root, "index.html"), "<h1>Game</h1>");
    fs.mkdirSync(path.join(root, "js"));
    fs.writeFileSync(path.join(root, "js", "game.js"), "console.log('hi')");

    const server = await startStaticServer(root);
    try {
      const index = await fetch(`${server.url}/`);
      expect(index.status).toBe(200);
      expect(await index.text()).toContain("Game");
      expect(index.headers.get("content-type")).toContain("text/html");
      expect(index.headers.get("x-content-type-options")).toBe("nosniff");
      const js = await fetch(`${server.url}/js/game.js`);
      expect(js.status).toBe(200);
      expect(js.headers.get("content-type")).toContain("text/javascript");
      expect(server.buildManifest.fileCount).toBe(2);
      expect(server.buildManifest.digest).toMatch(/^[0-9a-f]{64}$/);
      expect(server.buildManifest.files.map((f) => f.path)).toEqual(["index.html", "js/game.js"]);
    } finally {
      await server.close();
    }
  });

  it("blocks traversal, encoded traversal, directory listing and non-GET methods", async () => {
    const root = tempDir("gqa-static-");
    const outside = tempDir("gqa-outside-");
    dirs.push(root, outside);
    fs.writeFileSync(path.join(root, "index.html"), "index");
    fs.mkdirSync(path.join(root, "sub"));
    fs.writeFileSync(path.join(outside, "secret.txt"), "SECRET");

    const server = await startStaticServer(root);
    try {
      const encoded = await rawRequest(server.port, "/%2e%2e/%2e%2e/secret.txt");
      expect([400, 403, 404]).toContain(encoded.status);
      expect(encoded.body).not.toContain("SECRET");
      const literal = await rawRequest(server.port, "/../secret.txt");
      expect([400, 403, 404]).toContain(literal.status);
      const dir = await rawRequest(server.port, "/sub/");
      expect([403, 404]).toContain(dir.status);
      const backslash = await rawRequest(server.port, "/%2e%2e%5c%2e%2e%5csecret.txt");
      expect([400, 403, 404]).toContain(backslash.status);
      expect(backslash.body).not.toContain("SECRET");
      const doubleEncoded = await rawRequest(server.port, "/%252e%252e%252fsecret.txt");
      expect([400, 403, 404]).toContain(doubleEncoded.status);
      expect(doubleEncoded.body).not.toContain("SECRET");
      const literalBackslash = await rawRequest(server.port, "/..\\..\\secret.txt");
      expect([400, 403, 404]).toContain(literalBackslash.status);
      expect(literalBackslash.body).not.toContain("SECRET");
      const post = await rawRequest(server.port, "/index.html", "POST");
      expect(post.status).toBe(405);
      const head = await rawRequest(server.port, "/index.html", "HEAD");
      expect(head.status).toBe(200);
    } finally {
      await server.close();
    }
  });

  it("refuses dotfiles and directory symlink/junction escapes", async () => {
    const root = tempDir("gqa-static-");
    const outside = tempDir("gqa-outside-");
    dirs.push(root, outside);
    fs.writeFileSync(path.join(root, "index.html"), "index");
    fs.writeFileSync(path.join(root, ".env"), "SECRET_ENV");
    fs.writeFileSync(path.join(outside, "secret.txt"), "SECRET");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    try {
      fs.symlinkSync(outside, path.join(root, "linked"), linkType);
    } catch {
      /* junction/symlink unavailable */
    }
    const server = await startStaticServer(root);
    try {
      const dotfile = await rawRequest(server.port, "/.env");
      expect([403, 404]).toContain(dotfile.status);
      expect(dotfile.body).not.toContain("SECRET");
      const viaDir = await rawRequest(server.port, "/linked/secret.txt");
      expect([403, 404]).toContain(viaDir.status);
      expect(viaDir.body).not.toContain("SECRET");
    } finally {
      await server.close();
    }
  });

  it("refuses symlinks that escape the build root", async () => {
    const root = tempDir("gqa-static-");
    const outside = tempDir("gqa-outside-");
    dirs.push(root, outside);
    fs.writeFileSync(path.join(root, "index.html"), "index");
    fs.writeFileSync(path.join(outside, "secret.txt"), "SECRET");
    try {
      fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt"), "file");
    } catch {
      return; // symlink privileges unavailable
    }
    const server = await startStaticServer(root);
    try {
      const res = await rawRequest(server.port, "/link.txt");
      expect([403, 404]).toContain(res.status);
      expect(res.body).not.toContain("SECRET");
    } finally {
      await server.close();
    }
  });
});
