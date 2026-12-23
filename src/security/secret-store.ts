import fs from "node:fs";
import path from "node:path";

export const SECRET_REF_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

interface SecretFile {
  version: 1;
  secrets: Record<string, string>;
}

/**
 * Local secret store for agent API keys. Kept outside agent-config.json so
 * configuration exports never contain credentials. Files are created with
 * owner-only permissions (0600) and replaced atomically.
 */
export class SecretStore {
  readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "secrets.json");
  }

  private read(): SecretFile {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf-8")) as Partial<SecretFile>;
      const secrets: Record<string, string> = {};
      if (raw && raw.secrets && typeof raw.secrets === "object") {
        for (const [ref, value] of Object.entries(raw.secrets)) {
          if (SECRET_REF_PATTERN.test(ref) && typeof value === "string") secrets[ref] = value;
        }
      }
      return { version: 1, secrets };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, secrets: {} };
      throw err;
    }
  }

  private write(data: SecretFile): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}-${Date.now()}`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
      try {
        fs.chmodSync(tmp, 0o600);
      } catch {
        /* Windows does not apply POSIX modes */
      }
      fs.renameSync(tmp, this.file);
      try {
        fs.chmodSync(this.file, 0o600);
      } catch {
        /* best effort */
      }
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw err;
    }
  }

  get(ref: string | undefined | null): string | undefined {
    if (!ref || !SECRET_REF_PATTERN.test(ref)) return undefined;
    const value = this.read().secrets[ref];
    return value && value.length > 0 ? value : undefined;
  }

  set(ref: string, value: string): void {
    if (!SECRET_REF_PATTERN.test(ref)) throw new Error(`Invalid secret ref: ${ref}`);
    const data = this.read();
    data.secrets[ref] = value;
    this.write(data);
  }

  delete(ref: string): void {
    if (!SECRET_REF_PATTERN.test(ref)) return;
    const data = this.read();
    if (!(ref in data.secrets)) return;
    delete data.secrets[ref];
    this.write(data);
  }

  has(ref: string | undefined | null): boolean {
    return this.get(ref) !== undefined;
  }
}

export function secretRefForConnection(id: string): string {
  return `conn:${id}`;
}

export function defaultSecretRef(): string {
  return "default";
}

/** Write a JSON config file with owner-only permissions, atomically. */
export function writePrivateJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* Windows */
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

