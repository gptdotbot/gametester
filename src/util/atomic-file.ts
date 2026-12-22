import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function renameAtomic(tmp: string, dest: string): void {
  try {
    fs.renameSync(tmp, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (process.platform === "win32" && (code === "EPERM" || code === "EEXIST" || code === "EACCES")) {
      try {
        fs.unlinkSync(dest);
      } catch {
        /* destination may not exist */
      }
      fs.renameSync(tmp, dest);
      return;
    }
    throw err;
  }
}

/**
 * Write a file atomically: temp file in the same directory, then rename.
 * A failed write never leaves a partial target file; temp files are removed.
 */
export function writeFileAtomic(absPath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmp = `${absPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, content);
    renameAtomic(tmp, absPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* temp may not exist */
    }
    throw err;
  }
}
