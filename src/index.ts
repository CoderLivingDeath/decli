import { configSchema, type CliConfig } from "./config/schema";
import { toIssues, type ValidationIssue } from "./config/issues";

export * from "./config/schema";
export { loadConfig, detectFormat, type ConfigFormat } from "./config/formats";
export { toIssues, formatIssuePath, type ValidationIssue } from "./config/issues";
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
