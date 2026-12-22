declare module "archiver" {
  import type { Writable } from "node:stream";

  export interface ZipArchiveOptions {
    zlib?: { level?: number };
  }

  export class ZipArchive {
    constructor(options?: ZipArchiveOptions);
    pipe<T extends Writable>(destination: T): T;
    file(filepath: string, data: { name: string }): this;
    finalize(): Promise<void>;
    on(event: "error", listener: (err: Error) => void): this;
    on(event: "warning", listener: (err: Error & { code?: string }) => void): this;
  }
}
