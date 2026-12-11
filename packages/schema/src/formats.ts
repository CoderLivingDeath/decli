import { readFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import { parseXmlApplication, type XmlScriptBody } from "./xml";

export type ConfigFormat = "json" | "toml" | "yaml" | "typescript" | "xml";

export const INCLUDE_KEY = "$include";

const FORMAT_BY_EXTENSION: Record<string, ConfigFormat> = {
  ".json": "json",
  ".toml": "toml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "typescript",
  ".mjs": "typescript",
  ".cjs": "typescript",
};

export function detectFormat(file: string): ConfigFormat | undefined {
  if (file.toLowerCase().endsWith(".decli.xml")) {
    return "xml";
  }

  return FORMAT_BY_EXTENSION[extname(file).toLowerCase()];
}

export interface XmlApplication {
  readonly config: unknown;
  readonly scripts: readonly XmlScriptBody[];
}

/** Загружает `.decli.xml`: тело конфига и исходники скриптов. */
export async function loadXmlApplication(file: string): Promise<XmlApplication> {
  return loadXmlFile(resolve(file), []);
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isIncludeDirective(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value) && Object.hasOwn(value, INCLUDE_KEY);
}

/**
 * Читает конфиг любого поддерживаемого вида и раскрывает `$include`.
 * Для TS/JS берётся default export (или именованный `config`).
 */
export async function loadConfig(file: string): Promise<unknown> {
  return loadConfigFile(resolve(file), []);
}

async function loadConfigFile(
  absolute: string,
  stack: readonly string[],
): Promise<unknown> {
  if (stack.includes(absolute)) {
    throw new Error(
      `circular ${INCLUDE_KEY}: ${[...stack, absolute].join(" -> ")}`,
    );
  }

  if (detectFormat(absolute) === "xml") {
    const application = await loadXmlFile(absolute, stack);
    return application.config;
  }

  const raw = await readConfigFile(absolute);
  return resolveIncludes(raw, dirname(absolute), [...stack, absolute]);
}

async function loadXmlFile(
  absolute: string,
  stack: readonly string[],
): Promise<XmlApplication> {
  const source = stripBom(await readFile(absolute, "utf8"));
  const document = parseXmlApplication(source);
  const body = parseConfigSource(document.config.body, document.config.lang);
  const config = await resolveIncludes(body, dirname(absolute), [
    ...stack,
    absolute,
  ]);

  return { config, scripts: document.scripts };
}

function parseConfigSource(source: string, format: ConfigFormat): unknown {
  switch (format) {
    case "json":
      return JSON.parse(source);
    case "toml":
      return parseToml(source);
    case "yaml":
      return parseYaml(source);
    case "typescript":
    case "xml":
      throw new Error(`unsupported XML config language: ${format}`);
  }
}

async function readConfigFile(absolute: string): Promise<unknown> {
  const format = detectFormat(absolute);

  if (format === undefined) {
    const extension = extname(absolute) || "(no extension)";
    throw new Error(`unsupported config extension: ${extension}`);
  }

  if (format === "typescript") {
    const module = (await import(pathToFileURL(absolute).href)) as Record<string, unknown>;
    const config = module.default ?? module.config;

    if (config === undefined) {
      throw new Error(
        `${absolute} must export the config as a default export (or a named \`config\` export)`,
      );
    }

    return config;
  }

  const source = stripBom(await readFile(absolute, "utf8"));

  return parseConfigSource(source, format);
}

async function resolveIncludes(
  value: unknown,
  baseDir: string,
  stack: readonly string[],
): Promise<unknown> {
  if (Array.isArray(value)) {
    const result: unknown[] = [];

    for (const item of value) {
      if (!isIncludeDirective(item)) {
        result.push(await resolveIncludes(item, baseDir, stack));
        continue;
      }

      assertSingleIncludeKey(item);
      const included = await loadInclude(item[INCLUDE_KEY], baseDir, stack);

      if (Array.isArray(included)) {
        result.push(...included);
      } else {
        result.push(included);
      }
    }

    return result;
  }

  if (isPlainObject(value)) {
    if (isIncludeDirective(value)) {
      assertSingleIncludeKey(value);
      return loadInclude(value[INCLUDE_KEY], baseDir, stack);
    }

    const result: Record<string, unknown> = {};

    for (const [key, item] of Object.entries(value)) {
      result[key] = await resolveIncludes(item, baseDir, stack);
    }

    return result;
  }

  return value;
}

function assertSingleIncludeKey(directive: Record<string, unknown>): void {
  if (Object.keys(directive).length !== 1) {
    throw new Error(`"${INCLUDE_KEY}" must be the only key in its object`);
  }
}

async function loadInclude(
  refs: unknown,
  baseDir: string,
  stack: readonly string[],
): Promise<unknown> {
  const list = Array.isArray(refs) ? refs : [refs];

  if (list.length === 0) {
    throw new Error(`"${INCLUDE_KEY}" requires at least one path`);
  }

  for (const ref of list) {
    if (typeof ref !== "string" || ref.length === 0) {
      throw new Error(
        `"${INCLUDE_KEY}" must be a file path or an array of file paths`,
      );
    }

    if (isAbsolute(ref)) {
      throw new Error(`"${INCLUDE_KEY}" paths must be relative`);
    }
  }

  const values: unknown[] = [];

  for (const ref of list as string[]) {
    const absolute = resolve(baseDir, ref);

    try {
      values.push(await loadConfigFile(absolute, stack));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`cannot ${INCLUDE_KEY} "${ref}": ${reason}`);
    }
  }

  return combineIncludes(values);
}

function combineIncludes(values: readonly unknown[]): unknown {
  if (values.length === 1) {
    return values[0];
  }

  if (values.every((value) => Array.isArray(value))) {
    const concatenated: unknown[] = [];

    for (const value of values) {
      concatenated.push(...(value as unknown[]));
    }

    return concatenated;
  }

  if (values.every(isPlainObject)) {
    const merged: Record<string, unknown> = {};

    for (const value of values) {
      for (const [key, item] of Object.entries(value)) {
        if (Object.hasOwn(merged, key)) {
          throw new Error(
            `duplicate key "${key}" while merging ${INCLUDE_KEY} targets`,
          );
        }
        merged[key] = item;
      }
    }

    return merged;
  }

  throw new Error(
    `multiple ${INCLUDE_KEY} targets must be all objects or all arrays`,
  );
}
