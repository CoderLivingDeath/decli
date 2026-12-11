import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import {
  configSchema,
  loadConfig,
  toIssues,
  type CliConfig,
  type CommandSpec,
  type JsonValue,
} from "@decli/schema";

export interface WorkflowStep {
  readonly id: string;
  readonly command: string;
  readonly config?: string;
  readonly args?: Readonly<Record<string, JsonValue>>;
  readonly options?: Readonly<Record<string, JsonValue>>;
  readonly dependsOn?: readonly string[];
}

export interface WorkflowDefinition {
  readonly specVersion: 1;
  readonly name: string;
  readonly config?: string;
  readonly steps: readonly WorkflowStep[];
}

export interface WorkflowPlan {
  readonly workflowPath: string;
  readonly directory: string;
  readonly definition: WorkflowDefinition;
  readonly configs: ReadonlyMap<string, CliConfig>;
  readonly commands: ReadonlyMap<string, CommandSpec>;
  readonly digest: string;
}

export class WorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowError";
  }
}

export class WorkflowDefinitionError extends WorkflowError {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowDefinitionError";
  }
}

export class WorkflowStateError extends WorkflowError {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowStateError";
  }
}

const DEFINITION_KEYS = new Set(["specVersion", "name", "config", "steps"]);
const STEP_KEYS = new Set([
  "id",
  "command",
  "config",
  "args",
  "options",
  "dependsOn",
]);
const REFERENCE = /\$\{steps\.([^.}]+)\.([^.}]+)\}/g;
const REFERENCE_FIELDS = new Set(["exitCode", "stdout", "stderr"]);
const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }

  if (isPlainObject(value)) {
    return Object.values(value).every(isJsonValue);
  }

  return false;
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new WorkflowDefinitionError(
        `${path} has unknown field "${key}"`,
      );
    }
  }
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new WorkflowDefinitionError(`${path} must be a non-empty string`);
  }

  return value;
}

function readInputs(value: unknown, path: string): Record<string, JsonValue> {
  if (!isPlainObject(value)) {
    throw new WorkflowDefinitionError(`${path} must be an object`);
  }

  for (const [key, item] of Object.entries(value)) {
    if (!isJsonValue(item)) {
      throw new WorkflowDefinitionError(
        `${path}.${key} must be a JSON value`,
      );
    }
  }

  return value as Record<string, JsonValue>;
}

/** Разбирает и проверяет структуру workflow до загрузки конфигов шагов. */
export function parseWorkflow(raw: unknown): WorkflowDefinition {
  if (!isPlainObject(raw)) {
    throw new WorkflowDefinitionError("workflow document must be an object");
  }

  assertKnownKeys(raw, DEFINITION_KEYS, "workflow");

  if (raw.specVersion !== 1) {
    throw new WorkflowDefinitionError(
      `unsupported workflow specVersion "${String(raw.specVersion)}"; expected 1`,
    );
  }

  const name = requireString(raw.name, "workflow.name");

  if (!NAME_PATTERN.test(name)) {
    throw new WorkflowDefinitionError(
      'workflow.name must be kebab-case, e.g. "release"',
    );
  }

  if (raw.config !== undefined) {
    requireString(raw.config, "workflow.config");
  }

  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    throw new WorkflowDefinitionError("workflow.steps must be a non-empty array");
  }

  const steps: WorkflowStep[] = [];
  const seen = new Set<string>();

  raw.steps.forEach((value, index) => {
    const path = `workflow.steps[${index}]`;

    if (!isPlainObject(value)) {
      throw new WorkflowDefinitionError(`${path} must be an object`);
    }

    assertKnownKeys(value, STEP_KEYS, path);

    const id = requireString(value.id, `${path}.id`);

    if (seen.has(id)) {
      throw new WorkflowDefinitionError(`duplicate step id "${id}"`);
    }
    seen.add(id);

    const command = requireString(value.command, `${path}.command`);
    const config =
      value.config === undefined
        ? undefined
        : requireString(value.config, `${path}.config`);
    const args =
      value.args === undefined
        ? undefined
        : readInputs(value.args, `${path}.args`);
    const options =
      value.options === undefined
        ? undefined
        : readInputs(value.options, `${path}.options`);

    let dependsOn: string[] | undefined;
    if (value.dependsOn !== undefined) {
      if (
        !Array.isArray(value.dependsOn) ||
        !value.dependsOn.every((item) => typeof item === "string" && item.length > 0)
      ) {
        throw new WorkflowDefinitionError(
          `${path}.dependsOn must be an array of step ids`,
        );
      }
      dependsOn = [...value.dependsOn];
    }

    steps.push({
      id,
      command,
      ...(config === undefined ? {} : { config }),
      ...(args === undefined ? {} : { args }),
      ...(options === undefined ? {} : { options }),
      ...(dependsOn === undefined ? {} : { dependsOn }),
    });
  });

  validateDependencies(steps);
  validateReferences(steps);

  return {
    specVersion: 1,
    name,
    ...(raw.config === undefined ? {} : { config: raw.config as string }),
    steps,
  };
}

function validateDependencies(steps: readonly WorkflowStep[]): void {
  const indexById = new Map(steps.map((step, index) => [step.id, index]));

  for (const step of steps) {
    for (const dependency of step.dependsOn ?? []) {
      if (!indexById.has(dependency)) {
        throw new WorkflowDefinitionError(
          `step "${step.id}" depends on unknown step "${dependency}"`,
        );
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const edges = new Map(
    steps.map((step) => [step.id, [...(step.dependsOn ?? [])]]),
  );

  const visit = (id: string, trail: readonly string[]): void => {
    if (visiting.has(id)) {
      throw new WorkflowDefinitionError(
        `dependency cycle: ${[...trail, id].join(" -> ")}`,
      );
    }

    if (visited.has(id)) {
      return;
    }

    visiting.add(id);
    for (const dependency of edges.get(id) ?? []) {
      visit(dependency, [...trail, id]);
    }
    visiting.delete(id);
    visited.add(id);
  };

  for (const step of steps) {
    visit(step.id, []);
  }

  steps.forEach((step, index) => {
    for (const dependency of step.dependsOn ?? []) {
      if (indexById.get(dependency)! >= index) {
        throw new WorkflowDefinitionError(
          `step "${step.id}" has forward dependency "${dependency}"; dependencies must point to earlier steps`,
        );
      }
    }
  });
}

function validateReferences(steps: readonly WorkflowStep[]): void {
  const indexById = new Map(steps.map((step, index) => [step.id, index]));

  steps.forEach((step, index) => {
    for (const value of [
      ...Object.values(step.args ?? {}),
      ...Object.values(step.options ?? {}),
    ]) {
      for (const reference of collectReferences(value)) {
        const target = indexById.get(reference.id);

        if (target === undefined) {
          throw new WorkflowDefinitionError(
            `step "${step.id}" references unknown step "${reference.id}"`,
          );
        }

        if (target >= index) {
          throw new WorkflowDefinitionError(
            `step "${step.id}" references later step "${reference.id}"`,
          );
        }

        if (!REFERENCE_FIELDS.has(reference.field)) {
          throw new WorkflowDefinitionError(
            `step "${step.id}" references unknown result field "${reference.field}"`,
          );
        }
      }
    }
  });
}

function collectReferences(
  value: JsonValue,
): Array<{ id: string; field: string }> {
  if (typeof value === "string") {
    return [...value.matchAll(REFERENCE)].map((match) => ({
      id: match[1]!,
      field: match[2]!,
    }));
  }

  if (Array.isArray(value)) {
    return value.flatMap(collectReferences);
  }

  if (isPlainObject(value)) {
    return Object.values(value).flatMap((item) =>
      collectReferences(item as JsonValue),
    );
  }

  return [];
}

export async function loadWorkflow(workflowPath: string): Promise<WorkflowDefinition> {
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

  return parseWorkflow(raw);
}

/** Проверяет конфиги, команды и входы всех шагов; ничего не исполняет. */
export async function prepareWorkflow(
  workflowPath: string,
  parsed?: WorkflowDefinition,
): Promise<WorkflowPlan> {
  const absolute = resolve(workflowPath);
  const definition = parsed ?? (await loadWorkflow(absolute));
  const directory = dirname(absolute);
  const configCache = new Map<string, CliConfig>();
  const configs = new Map<string, CliConfig>();
  const commands = new Map<string, CommandSpec>();

  for (const step of definition.steps) {
    const configRef = step.config ?? definition.config;

    if (configRef === undefined) {
      throw new WorkflowDefinitionError(
        `step "${step.id}" has no config; set workflow.config or step.config`,
      );
    }

    const configPath = resolve(directory, configRef);
    let config = configCache.get(configPath);

    if (config === undefined) {
      let raw: unknown;

      try {
        raw = await loadConfig(configPath);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new WorkflowDefinitionError(
          `cannot load config "${configPath}" for step "${step.id}": ${reason}`,
        );
      }

      const parsed = configSchema.safeParse(raw);

      if (!parsed.success) {
        const details = toIssues(parsed.error)
          .map((issue) => `  ${issue.path || "<root>"}: ${issue.message}`)
          .join("\n");
        throw new WorkflowDefinitionError(
          `invalid config "${configPath}" for step "${step.id}":\n${details}`,
        );
      }

      config = parsed.data;
      configCache.set(configPath, config);
    }

    const command = resolveCommand(config, step.command);

    if (command === undefined) {
      throw new WorkflowDefinitionError(
        `step "${step.id}" has unknown command "${step.command}" in "${configPath}"`,
      );
    }

    validateStepInputs(step, command);
    configs.set(step.id, config);
    commands.set(step.id, command);
  }

  return {
    workflowPath: absolute,
    directory,
    definition,
    configs,
    commands,
    digest: workflowDigest(definition),
  };
}

export function resolveCommand(
  config: CliConfig,
  commandPath: string,
): CommandSpec | undefined {
  const tokens = commandPath.trim().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return undefined;
  }

  let level: Record<string, CommandSpec> = config.commands;
  let node: CommandSpec | undefined;

  for (const [index, token] of tokens.entries()) {
    node = level[token] ?? findAlias(level, token);

    if (node === undefined) {
      return undefined;
    }

    const last = index === tokens.length - 1;

    if (last) {
      return node.commands === undefined ? node : undefined;
    }

    if (node.commands === undefined) {
      return undefined;
    }

    level = node.commands;
  }

  return undefined;
}

function findAlias(
  level: Record<string, CommandSpec>,
  token: string,
): CommandSpec | undefined {
  for (const command of Object.values(level)) {
    if (command.aliases?.includes(token) === true) {
      return command;
    }
  }

  return undefined;
}

/** Проверяет, что входы шага объявлены командой; общий код для статических и сгенерированных шагов. */
export function validateStepInputs(step: WorkflowStep, command: CommandSpec): void {
  const argNames = new Set((command.args ?? []).map((arg) => arg.name));

  for (const name of Object.keys(step.args ?? {})) {
    if (!argNames.has(name)) {
      throw new WorkflowDefinitionError(
        `step "${step.id}" passes unknown argument "${name}" to "${step.command}"`,
      );
    }
  }

  const optionNames = new Set((command.options ?? []).map((option) => option.name));

  for (const name of Object.keys(step.options ?? {})) {
    if (!optionNames.has(name)) {
      throw new WorkflowDefinitionError(
        `step "${step.id}" passes unknown option "${name}" to "${step.command}"`,
      );
    }
  }
}

/** Канонический SHA-256 документа workflow для проверки resume. */
export function workflowDigest(definition: WorkflowDefinition): string {
  return canonicalDigest(definition);
}

/** Канонический SHA-256 любого JSON-значения; адаптивный документ хэшируется целиком. */
export function canonicalDigest(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }

  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();

    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}
