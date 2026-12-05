import {
  configSchema,
  toIssues,
  type CliConfig,
  type ValidationIssue,
} from "@decli/schema";

export * from "@decli/schema";
export {
  runCli,
  runEmbedded,
  runProgram,
  type EmbeddedRunOptions,
  type RunOptions,
  type RunnerOptions,
} from "./runtime/run";
export {
  HandlerRegistry,
  StaticHandlerRegistry,
  splitHandlerRef,
  type HandlerResolver,
  type HandlerTarget,
} from "./runtime/handlers";
export { buildBundle, type BuildOptions } from "./build/build";
export { buildCli } from "./build/cli";
export type {
  Context,
  RunContext,
  Handler,
  Validator,
  CommandValidator,
  LogLevel,
  OptionValue,
} from "./runtime/types";
export { StorageError } from "./storage/errors";
export type {
  Storage,
  StorageHandle,
  ConfigStorageHandle,
  EnvStorageHandle,
  LogStorageHandle,
  TempStorageHandle,
  CustomStorageHandle,
  StorageValidationIssue,
  StorageValidationResult,
  StorageValidator,
} from "./storage/types";

export type ValidationResult =
  | { ok: true; config: CliConfig }
  | { ok: false; issues: ValidationIssue[] };

/** Проверяет уже загруженный объект конфигурации. */
export function validateConfig(input: unknown): ValidationResult {
  const result = configSchema.safeParse(input);

  if (result.success) {
    return { ok: true, config: result.data };
  }

  return { ok: false, issues: toIssues(result.error) };
}
