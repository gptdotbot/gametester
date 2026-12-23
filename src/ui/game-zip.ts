import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { InvalidInputError } from "../contracts/errors.js";

function check(ok: boolean, message = "Invalid ZIP archive"): asserts ok {
  if (!ok) throw new InvalidInputError(message);
}

// Consult the central directory because streaming writers can defer sizes
// and checksums until after each compressed payload.
function* entries(zip: Buffer) {
  let end = zip.length - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && (zip.readUInt32LE(end) !== 0x06054b50 ||
    end + 22 + zip.readUInt16LE(end + 20) !== zip.length)) end--;
  check(end >= first && zip.readUInt32LE(end + 4) === 0);
  const count = zip.readUInt16LE(end + 10);
  check(count <= 2000, "ZIP exceeds 2,000 entries");
  check(zip.readUInt16LE(end + 8) === count);
  const central = zip.readUInt32LE(end + 16);
  check(central + zip.readUInt32LE(end + 12) === end);
  let cursor = central;
  let remaining = 250 * 1024 * 1024;
  for (let i = 0; i < count; i++) {
    const c = cursor;
    check(c + 46 <= end && zip.readUInt32LE(c) === 0x02014b50);
    const method = zip.readUInt16LE(c + 10);
    const compressed = zip.readUInt32LE(c + 20);
    const size = zip.readUInt32LE(c + 24);
    const length = zip.readUInt16LE(c + 28);
    const local = zip.readUInt32LE(c + 42);
    cursor += 46 + length + zip.readUInt16LE(c + 30) + zip.readUInt16LE(c + 32);
    check(cursor <= end && local + 30 <= central && zip.readUInt32LE(local) === 0x04034b50);
    check((zip.readUInt16LE(c + 8) & 1) === 0 && (method === 0 || method === 8),
      "Use an unencrypted ZIP with stored or deflated files");
    check(zip.readUInt16LE(local + 8) === method && zip.readUInt16LE(local + 26) === length);
    const raw = zip.subarray(c + 46, c + 46 + length);
    check(raw.equals(zip.subarray(local + 30, local + 30 + length)));
    const name = raw.toString("utf8").replaceAll("\\", "/");
    const directory = name.endsWith("/");
    const parts = (directory ? name.slice(0, -1) : name).split("/");
    check(!name.includes("..") && parts.length <= 128 && parts.every(part =>
      part !== "" && !/[:\x00-\x1f]|[. ]$/.test(part) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)), "Unsafe ZIP path");
    remaining -= size;
    check(remaining >= 0, "ZIP exceeds 250 MB uncompressed");
    const start = local + 30 + length + zip.readUInt16LE(local + 28);
    check(start + compressed <= central && (!directory || size === 0));
    const payload = zip.subarray(start, start + compressed);
    let data = payload;
    if (method === 8) {
      try {
        data = inflateRawSync(payload, { maxOutputLength: Math.max(1, size) });
      } catch {
        throw new InvalidInputError("Invalid compressed ZIP data");
      }
    }
    check(data.length === size && crc32(data) === zip.readUInt32LE(c + 16));
    yield { name, directory, data };
  }
  check(cursor === end);
}

export async function extractGameZip(dataDir: string, zip: Buffer) {
  const uploadId = randomUUID();
  const root = path.resolve(dataDir, "uploads");
  const dir = path.join(root, uploadId);
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(dir);
  try {
    // Never restore links or permissions from archive metadata.
    for (const { name, directory, data } of entries(zip)) {
      const file = path.join(dir, name);
      await fs.mkdir(directory ? file : path.dirname(file), { recursive: true });
      if (!directory) await fs.writeFile(file, data, { flag: "wx" });
    }
    const index = (name: string) => Number(path.posix.basename(name).toLowerCase() === "index.html");
    const htmlFiles = (await fs.readdir(dir, { recursive: true, withFileTypes: true }))
      .filter(file => file.isFile() && /\.html?$/i.test(file.name))
      .map(file => path.relative(dir, path.join(file.parentPath, file.name)).split(path.sep).join("/"))
      .filter(name => !name.split("/").includes("__MACOSX"))
      .sort((a, b) => index(b) - index(a) || a.length - b.length || a.localeCompare(b));
    return { uploadId, dir, htmlFiles };
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    if (["EEXIST", "ENOTDIR", "ENAMETOOLONG", "EINVAL"].includes((err as NodeJS.ErrnoException).code ?? "")) {
      throw new InvalidInputError("Invalid or conflicting ZIP paths");
    }
    throw err;
  }
}
