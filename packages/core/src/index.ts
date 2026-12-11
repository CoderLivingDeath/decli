import {
  configSchema,
  toIssues,
  type CliConfig,
  type ValidationIssue,
} from "@decli/schema";

export * from "@decli/schema";
// Чистые (без Bun-only импортов) entry points протокола, сборки и кодеков.
// Транспорты сюда не входят: они Bun-only и доступны как `decli/transports`.
export * from "@decli/protocol";
export * from "@decli/streaming";
export * from "@decli/codecs";
export {
  runCli,
  runEmbedded,
  runProgram,
  type EmbeddedRunOptions,
  type RunOptions,
  type RunnerOptions,
} from "./runtime/run";
export { watchCli, type WatchOptions } from "./runtime/watch";
export { LOCALES, resolveLocale, type Locale } from "./runtime/i18n";
export {
  executeRevision,
  type ExecuteRevisionOptions,
  type ExecutionResult,
} from "./streaming/execute";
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
