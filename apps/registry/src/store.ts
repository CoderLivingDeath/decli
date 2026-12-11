import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";

export type StorageConfig =
  | { kind: "local" }
  | {
      kind: "s3";
      bucket: string;
      endpoint?: string;
      region?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      sessionToken?: string;
    };

export interface ArchiveStorage {
  save(digest: string, bytes: Uint8Array): Promise<string>;
  read(locator: string): Promise<Uint8Array | null>;
  canWrite(): Promise<boolean>;
}

export function blobPath(dataDir: string, digest: string): string {
  return join(dataDir, "blobs", `${digest}.tar.gz`);
}

export function s3BlobKey(digest: string): string {
  return `blobs/${digest}.tar.gz`;
}

function isS3Locator(locator: string): boolean {
  return locator.startsWith("s3://");
}

function parseS3Locator(locator: string): { bucket: string; key: string } | null {
  if (!isS3Locator(locator)) {
    return null;
  }
  const rest = locator.slice("s3://".length);
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) {
    return null;
  }
  return { bucket: rest.slice(0, slash), key: rest.slice(slash + 1) };
}

async function readLocal(locator: string): Promise<Uint8Array | null> {
  if (isS3Locator(locator)) {
    return null;
  }
  const file = Bun.file(locator);
  if (!(await file.exists())) {
    return null;
  }
  return new Uint8Array(await file.arrayBuffer());
}

export async function saveBlob(dataDir: string, digest: string, bytes: Uint8Array): Promise<string> {
  const finalPath = blobPath(dataDir, digest);
  await mkdir(join(dataDir, "blobs"), { recursive: true });

  const tempPath = `${finalPath}.${process.pid}.${Date.now()}.tmp`;
  await Bun.write(tempPath, bytes);

  try {
    await rename(tempPath, finalPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST" || (error as NodeJS.ErrnoException).code === "EPERM") {
      await Bun.write(finalPath, bytes);
      return finalPath;
    }
    throw error;
  }

  return finalPath;
}

export async function canWriteDataDir(dataDir: string): Promise<boolean> {
  try {
    await mkdir(dataDir, { recursive: true });
    const probe = join(dataDir, `.ready-${process.pid}-${Date.now()}`);
    await Bun.write(probe, "ok");
    await Bun.file(probe).delete();
    return true;
  } catch {
    return false;
  }
}

class LocalArchiveStorage implements ArchiveStorage {
  constructor(private readonly dataDir: string) {}

  save(digest: string, bytes: Uint8Array): Promise<string> {
    return saveBlob(this.dataDir, digest, bytes);
  }

  read(locator: string): Promise<Uint8Array | null> {
    return readLocal(locator);
  }

  canWrite(): Promise<boolean> {
    return canWriteDataDir(this.dataDir);
  }
}

class S3ArchiveStorage implements ArchiveStorage {
  private readonly client: Bun.S3Client;
  private readonly bucket: string;

  constructor(config: Extract<StorageConfig, { kind: "s3" }>) {
    this.bucket = config.bucket;
    this.client = new Bun.S3Client({
      bucket: config.bucket,
      endpoint: config.endpoint,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      sessionToken: config.sessionToken,
    });
  }

  async save(digest: string, bytes: Uint8Array): Promise<string> {
    const key = s3BlobKey(digest);
    await this.client.write(key, bytes, { type: "application/gzip" });
    return `s3://${this.bucket}/${key}`;
  }

  async read(locator: string): Promise<Uint8Array | null> {
    const remote = parseS3Locator(locator);
    // Legacy archives keep their absolute local path in the database.
    if (remote === null) {
      return readLocal(locator);
    }
    const file = this.client.file(remote.key, { bucket: remote.bucket });
    if (!(await file.exists())) {
      return null;
    }
    return new Uint8Array(await file.arrayBuffer());
  }

  async canWrite(): Promise<boolean> {
    const probe = `.ready-${process.pid}-${Date.now()}`;
    try {
      await this.client.write(probe, "ok");
      await this.client.delete(probe);
      return true;
    } catch {
      return false;
    }
  }
}

export function createArchiveStorage(
  dataDir: string,
  config: StorageConfig = { kind: "local" },
): ArchiveStorage {
  return config.kind === "s3" ? new S3ArchiveStorage(config) : new LocalArchiveStorage(dataDir);
}
