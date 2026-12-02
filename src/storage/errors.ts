export class StorageError extends Error {
  readonly storage: string;
  readonly path?: string;

  constructor(storage: string, message: string, options?: { path?: string; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = "StorageError";
    this.storage = storage;
    this.path = options?.path;
  }
}
