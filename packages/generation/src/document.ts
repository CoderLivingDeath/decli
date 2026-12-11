import { resolve } from "node:path";
import { loadConfig } from "@decli/schema";
import {
  canonicalDigest,
  parseWorkflow,
  WorkflowDefinitionError,
  type WorkflowDefinition,
} from "@decli/workflow";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_STEPS = 8;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 300_000;
export const MIN_MAX_STEPS = 1;
export const MAX_MAX_STEPS = 64;

const TOKEN_ENV_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const RESERVED_TOKEN_ENVS = new Set([
  "DECLI_TOKEN",
  "DECLI_ADMIN_TOKEN",
  "DECLI_SIGNING_KEY",
  "DECLI_PRIVATE_KEY",
]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const DOCUMENT_KEYS = new Set([
  "specVersion",
  "name",
  "config",
  "steps",
  "generation",
]);
const GENERATION_KEYS = new Set([
  "adapter",
  "endpoint",
  "tokenEnv",
  "timeoutMs",
  "maxSteps",
]);

export interface GenerationConfig {
  readonly adapter: "http";
  readonly endpoint: string;
  readonly tokenEnv?: string;
  readonly timeoutMs: number;
  readonly maxSteps: number;
}

export interface AdaptiveDocument {
  readonly definition: WorkflowDefinition;
  readonly generation: GenerationConfig;
  /** SHA-256 полного документа, включая generation; попадает в state и запрос. */
  readonly digest: string;
}

/**
 * Читает документ тем же loader'ом, что и workflow: расширения и $include.
 * Документ без generation — статический workflow и сюда не относится (undefined).
 */
export async function loadAdaptiveDocument(
  workflowPath: string,
): Promise<AdaptiveDocument | undefined> {
  const absolute = resolve(workflowPath);
  let raw: unknown;

  try {
    raw = await loadConfig(absolute);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new WorkflowDefinitionError(
      `cannot load workflow "${absolute}": ${reason}`,
    );
  }

  if (!isPlainObject(raw) || !Object.hasOwn(raw, "generation")) {
    return undefined;
  }

  assertKnownKeys(raw, DOCUMENT_KEYS, "workflow");

  const definition = parseWorkflow({
    specVersion: raw.specVersion,
    name: raw.name,
    ...(raw.config === undefined ? {} : { config: raw.config }),
    steps: raw.steps,
  });

  return {
    definition,
    generation: parseGeneration(raw.generation),
    digest: canonicalDigest(raw),
  };
}

/** Строгая проверка блока generation; ошибка означает exit 2 до первого шага. */
export function parseGeneration(value: unknown): GenerationConfig {
  if (!isPlainObject(value)) {
    throw new WorkflowDefinitionError(
      "workflow.generation must be an object",
    );
  }

  assertKnownKeys(value, GENERATION_KEYS, "workflow.generation");

  if (value.adapter !== "http") {
    throw new WorkflowDefinitionError(
      `workflow.generation.adapter must be "http", got "${String(value.adapter)}"`,
    );
  }

  if (typeof value.endpoint !== "string" || value.endpoint.length === 0) {
    throw new WorkflowDefinitionError(
      "workflow.generation.endpoint must be a non-empty absolute URL",
    );
  }

  const endpoint = parseEndpoint(value.endpoint);

  if (value.tokenEnv !== undefined) {
    if (
      typeof value.tokenEnv !== "string" ||
      !TOKEN_ENV_PATTERN.test(value.tokenEnv)
    ) {
      throw new WorkflowDefinitionError(
        "workflow.generation.tokenEnv must match ^[A-Z_][A-Z0-9_]*$",
      );
    }

    if (RESERVED_TOKEN_ENVS.has(value.tokenEnv)) {
      throw new WorkflowDefinitionError(
        `workflow.generation.tokenEnv must not name the client credential "${value.tokenEnv}"`,
      );
    }
  }

  return {
    adapter: "http",
    endpoint: endpoint.href,
    ...(value.tokenEnv === undefined
      ? {}
      : { tokenEnv: value.tokenEnv as string }),
    timeoutMs: integerInRange(
      value.timeoutMs,
      "workflow.generation.timeoutMs",
      MIN_TIMEOUT_MS,
      MAX_TIMEOUT_MS,
      DEFAULT_TIMEOUT_MS,
    ),
    maxSteps: integerInRange(
      value.maxSteps,
      "workflow.generation.maxSteps",
      MIN_MAX_STEPS,
      MAX_MAX_STEPS,
      DEFAULT_MAX_STEPS,
    ),
  };
}

/** HTTPS обязателен вне loopback; plain HTTP разрешён только для локального генератора. */
export function parseEndpoint(value: string): URL {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new WorkflowDefinitionError(
      `workflow.generation.endpoint must be an absolute URL, got "${value}"`,
    );
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new WorkflowDefinitionError(
      `workflow.generation.endpoint must use https or loopback http, got "${url.protocol}"`,
    );
  }

  if (url.username !== "" || url.password !== "") {
    throw new WorkflowDefinitionError(
      "workflow.generation.endpoint must not contain credentials",
    );
  }

  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new WorkflowDefinitionError(
      `workflow.generation.endpoint must use https outside loopback, got "${url.origin}"`,
    );
  }

  return url;
}

function integerInRange(
  value: unknown,
  path: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new WorkflowDefinitionError(
      `${path} must be an integer in ${min}..${max}, got ${String(value)}`,
    );
  }

  return value;
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new WorkflowDefinitionError(`${path} has unknown field "${key}"`);
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
