import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { JsonValue, StorageFormat, StorageKind } from "../config/schema";

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}

export async function ensureParent(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
}

export async function readText(path: string): Promise<string> {
  return readFile(path, "utf8");
}

export async function writeText(path: string, text: string): Promise<void> {
  await ensureParent(path);
  await writeFile(path, text, "utf8");
}

export async function writeTextAtomic(path: string, text: string): Promise<void> {
  await ensureParent(path);

  const temporary = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporary, text, "utf8");
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function removePath(path: string, kind: StorageKind): Promise<void> {
  await rm(path, { recursive: kind === "dir", force: true });
}

export function parseContent(format: StorageFormat, text: string): JsonValue {
  switch (format) {
    case "json":
      return JSON.parse(text) as JsonValue;
    case "toml":
      return parseToml(text) as JsonValue;
    case "yaml":
      return parseYaml(text) as JsonValue;
  }
}

export function serializeContent(
  format: StorageFormat,
  value: JsonValue,
): string {
  switch (format) {
    case "json":
      return `${JSON.stringify(value, null, 2)}\n`;
    case "toml":
      return ensureTrailingNewline(stringifyToml(value as never));
    case "yaml":
      return stringifyYaml(value);
  }
}

export function ensureTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
