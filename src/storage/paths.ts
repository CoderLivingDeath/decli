import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { StorageBase, StorageSpec } from "../config/schema";

export interface StoragePathOptions {
  appDir: string;
  cwd: string;
  configDir: string;
  tempDir: string;
}

export function defaultTempDir(): string {
  return join(tmpdir(), "decli");
}

export function storageBaseDirectory(
  base: StorageBase,
  options: StoragePathOptions,
): string {
  switch (base) {
    case "app":
      return options.appDir;
    case "cwd":
      return options.cwd;
    case "config":
      return options.configDir;
    case "temp":
      return options.tempDir;
  }
}

export function resolveStoragePath(
  name: string,
  spec: StorageSpec,
  options: StoragePathOptions,
): string {
  const base = spec.base ?? (spec.type === "temp" ? "temp" : "cwd");
  const root = storageBaseDirectory(base, options);

  if (spec.path === undefined) {
    const prefix = spec.type === "temp" ? (spec.prefix ?? "decli-") : "decli-";
    return join(root, `${prefix}${randomUUID()}`);
  }

  if (isAbsolute(spec.path)) {
    throw new Error(`storage "${name}" path must be relative`);
  }

  const target = resolve(root, spec.path);
  const rel = relative(root, target);

  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(
      `storage "${name}" path must stay inside the "${base}" directory`,
    );
  }

  return target;
}
