import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export const UI_API_VERSION = 1;

export interface UiBuildFile {
  path: string;
  sha256: string;
  size: number;
}

export interface UiBuildManifest {
  version: string;
  apiVersion: number;
  clientVersion: string;
  files: UiBuildFile[];
}

/** Файлы сборки с путями через "/" и SHA-256, без самого манифеста. */
export async function collectBuildFiles(directory: string): Promise<UiBuildFile[]> {
  const files: UiBuildFile[] = [];
  await walk(directory, directory, files);
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

export async function createManifest(
  directory: string,
  version: string,
): Promise<UiBuildManifest> {
  const files = await collectBuildFiles(directory);
  if (files.length === 0) {
    throw new Error(`UI build directory ${directory} has no files`);
  }
  return {
    version,
    apiVersion: UI_API_VERSION,
    clientVersion: `^${version}`,
    files,
  };
}

/** Манифест пишется последним: частичная сборка не должна стать видимой. */
export async function writeManifest(
  directory: string,
  version: string,
): Promise<UiBuildManifest> {
  const manifest = await createManifest(directory, version);
  await writeFile(
    join(directory, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

async function walk(root: string, current: string, files: UiBuildFile[]): Promise<void> {
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const full = join(current, entry.name);
    if (entry.isDirectory()) {
      await walk(root, full, files);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    const path = relative(root, full).split(sep).join("/");
    if (path === "manifest.json") {
      continue;
    }
    const bytes = await readFile(full);
    files.push({
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.byteLength,
    });
  }
}
