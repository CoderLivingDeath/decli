import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";

export function blobPath(dataDir: string, digest: string): string {
  return join(dataDir, "blobs", `${digest}.tar.gz`);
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
