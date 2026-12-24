declare module "archiver" {
  import type { Writable } from "node:stream";

  export interface ZipArchiveOptions {
    store?: boolean;
    zlib?: { level?: number };
  }

  export class ZipArchive {
    constructor(options?: ZipArchiveOptions);
    pipe<T extends Writable>(destination: T): T;
    file(filepath: string, data: { name: string }): this;
    append(source: string | Buffer, data: { name: string }): this;
    abort(): this;
    finalize(): Promise<void>;
    on(event: "error", listener: (err: Error) => void): this;
    on(event: "warning", listener: (err: Error & { code?: string }) => void): this;
  }
}
