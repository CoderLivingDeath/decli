import { dirname, resolve } from "node:path";
import {
  configSchema,
  detectFormat,
  loadConfig,
  loadXmlApplication,
  toIssues,
  type CliConfig,
  type CommandSpec,
  type JsonValue,
  type XmlScriptBody,
} from "@decli/schema";
import { bindCommand } from "./bind";
import { createContext, createRunContext } from "./context";
import { CliError, SpecError, UsageError } from "./errors";
import { HandlerRegistry, type HandlerResolver } from "./handlers";
import {
  collectHelp,
  resolveHooks,
  runErrorHooks,
  runLifecycleHooks,
  type ResolvedHook,
} from "./hooks";
import {
  renderCommand,
  renderGroup,
  renderTopLevel,
  runnerHelp,
  topUsage,
  usageFor,
} from "./help";
import { createLogger } from "./logger";
import { parseArguments } from "./parse";
import type { Context, Sink } from "./types";
import { runCommandValidator, runValueValidators } from "./validators";
import { RUNNER_VERSION } from "./version";
import { createXmlHandlerRegistry } from "./xml";
import { StorageRegistry } from "../storage/registry";

export interface RunnerOptions {
  cwd?: string;
  appDir?: string;
  tempDir?: string;
  stdout?: Sink;
  stderr?: Sink;
  env?: Record<string, string | undefined>;
}

export interface RunOptions extends RunnerOptions {
  configPath: string;
  /** Аргументы CLI-спеки, без пути к конфигу. */
  argv?: readonly string[];
}

export interface EmbeddedRunOptions extends RunnerOptions {
  config: CliConfig;
  handlers: HandlerResolver;
  /** База для base: "config" и base: "app" в бандле. */
  configPath?: string;
  argv?: readonly string[];
}

interface RunConfigOptions extends RunnerOptions {
  configPath: string;
  handlers: HandlerResolver;
  argv?: readonly string[];
}

/**
 * Раннер: `decli <config> <command> [args...]`.
 */
export async function runProgram(
  argv: readonly string[],
  options: RunnerOptions = {},
): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  if (argv.length === 0) {
    stderr.write(`${runnerHelp(RUNNER_VERSION)}\n`);
    return 2;
  }

  const first = argv[0]!;

  if (first === "-h" || first === "--help") {
    stdout.write(`${runnerHelp(RUNNER_VERSION)}\n`);
    return 0;
  }

  if (first === "-V" || first === "--version") {
    stdout.write(`decli ${RUNNER_VERSION}\n`);
    return 0;
  }

  if (first.startsWith("-")) {
    stderr.write(`error: unknown option '${first}'\n\n${runnerHelp(RUNNER_VERSION)}\n`);
    return 2;
  }

  return runCli({ ...options, configPath: first, argv: argv.slice(1) });
}

/**
 * Загружает конфиг с диска и исполняет команду.
 */
export async function runCli(options: RunOptions): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const stderr = options.stderr ?? process.stderr;
  const configPath = resolve(cwd, options.configPath);

  try {
    const loaded = await loadConfigCatching(configPath);
    const parsed = configSchema.safeParse(loaded.raw);

    if (!parsed.success) {
      const details = toIssues(parsed.error)
        .map((issue) => `  ${issue.path || "<root>"}: ${issue.message}`)
        .join("\n");
      throw new SpecError(`invalid configuration:\n${details}`);
    }

    const handlers =
      loaded.scripts === undefined
        ? new HandlerRegistry(dirname(configPath))
        : await createXmlHandlerRegistry(configPath, parsed.data, loaded.scripts);

    return runConfig(parsed.data, {
      ...options,
      cwd,
      configPath,
      handlers,
    });
  } catch (error) {
    return reportFailure(error, {
      stderr,
      hooks: [],
      context: undefined,
      usage: `${configPath} <command> [options]`,
      verbose: false,
      quiet: false,
      cwd,
      specPath: configPath,
      variables: {},
    });
  }
}

/**
 * Исполняет уже загруженный конфиг; используется бандлом.
 */
export async function runEmbedded(options: EmbeddedRunOptions): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const configPath = resolve(
    cwd,
    options.configPath ?? process.argv[1] ?? process.execPath,
  );

  return runConfig(options.config, {
    ...options,
    cwd,
    configPath,
    handlers: options.handlers,
  });
}

/**
 * Общий путь исполнения после загрузки и валидации конфига.
 */
async function runConfig(
  config: CliConfig,
  options: RunConfigOptions,
): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const env = options.env ?? process.env;
  const argv = [...(options.argv ?? [])];
  const configPath = resolve(cwd, options.configPath);

  let verbose = false;
  let quiet = false;
  let usage = `${configPath} <command> [options]`;
  let hooks: ResolvedHook[] = [];
  let context: Context | undefined;
  let variables: Readonly<Record<string, JsonValue>> = {};
  let storageRegistry: StorageRegistry | undefined;
  let exitCode = 0;

  try {
    const registry = options.handlers;

    hooks = await resolveHooks(config.hooks ?? [], registry);
    variables = Object.freeze({ ...(config.variables ?? {}) });

    try {
      storageRegistry = new StorageRegistry(config, {
        configPath,
        cwd,
        appDir: options.appDir,
        tempDir: options.tempDir,
        handlerRegistry: registry,
        stderr,
      });
    } catch (error) {
      throw asStorageSpecError(error);
    }

    const storages = storageRegistry.record();

    const makeContext = (commandName: string): Context => {
      const base = {
        command: commandName,
        variables,
        cwd,
        specPath: configPath,
        verbose,
        quiet,
        storages,
      };
      const logger = createLogger({
        base,
        stderr,
        hooks,
        sinks: storageRegistry?.logSinks(),
      });
      const next = createContext({ ...base, log: logger.log });

      storageRegistry?.setContext(next);
      return next;
    };

    const resolution = resolvePath(config, argv);

    verbose = resolution.verbose;
    quiet = resolution.quiet;

    if (resolution.kind === "version") {
      stdout.write(`${config.name}${config.version ? ` ${config.version}` : ""}\n`);
      return 0;
    }

    if (resolution.kind === "help") {
      const commandPath = resolution.path.join(" ");
      const custom = await collectHelp(hooks, {
        ...makeContext(commandPath),
        command: commandPath === "" ? undefined : commandPath,
      });
      const text =
        custom ??
        (resolution.node === undefined
          ? renderTopLevel(config)
          : resolution.node.commands !== undefined
            ? renderGroup(config, resolution.path, resolution.node)
            : renderCommand(config, resolution.path, resolution.node));

      stdout.write(`${text}\n`);
      return 0;
    }

    const { path: commandPath, node: command, rest } = resolution;
    const commandName = commandPath.join(" ");
    usage = usageFor(config, commandPath, command);
    context = makeContext(commandName);

    if (hasHelpFlag(rest)) {
      const custom = await collectHelp(hooks, { ...context, command: commandName });
      stdout.write(`${custom ?? renderCommand(config, commandPath, command)}\n`);
      return 0;
    }

    if (hasVersionFlag(rest)) {
      stdout.write(`${config.name}${config.version ? ` ${config.version}` : ""}\n`);
      return 0;
    }

    const storageIssues = await runStorageAction(() => storageRegistry!.preflight());

    if (storageIssues.length > 0) {
      throw new SpecError(
        `invalid storages:\n${storageIssues
          .map((issue) => `  ${issue.path || "<root>"}: ${issue.message}`)
          .join("\n")}`,
      );
    }

    await runStorageAction(() => storageRegistry!.createPhase("onLoad"));

    await runLifecycleHooks(hooks, "beforeParse", { ...context, argv: rest });

    const rawArguments = parseArguments(command, rest, { verbose, quiet });

    verbose = rawArguments.globals.verbose;
    quiet = rawArguments.globals.quiet;
    context = makeContext(commandName);

    const bound = bindCommand({ command, raw: rawArguments, cwd, env, usage });
    const runContext = createRunContext(context, bound);

    await runValueValidators({ command, bound, context, registry, usage });

    if (command.validate !== undefined) {
      await runCommandValidator(registry, command.validate, runContext, usage);
    }

    await runLifecycleHooks(hooks, "afterParse", runContext);
    await runStorageAction(() => storageRegistry!.createPhase("onRun"));

    await runLifecycleHooks(hooks, "beforeRun", runContext);

    if (command.handler === undefined) {
      throw new SpecError(`command "${commandName}" has no handler`);
    }

    const handler = await registry.resolve(command.handler);
    const result = await handler(runContext);
    const resultCode = typeof result === "number" ? normalizeExitCode(result) : 0;
    exitCode = resultCode;

    await runLifecycleHooks(hooks, "afterRun", runContext);

    return resultCode;
  } catch (error) {
    exitCode = await reportFailure(error, {
      stderr,
      hooks,
      context,
      usage,
      verbose,
      quiet,
      cwd,
      specPath: configPath,
      variables,
    });

    return exitCode;
  } finally {
    if (storageRegistry !== undefined) {
      try {
        await storageRegistry.cleanup(exitCode);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        stderr.write(`warning: storage cleanup failed: ${reason}\n`);
      }
    }
  }
}

async function runStorageAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw asStorageSpecError(error);
  }
}

function asStorageSpecError(error: unknown): SpecError {
  if (error instanceof SpecError) {
    return error;
  }

  const reason = error instanceof Error ? error.message : String(error);
  return new SpecError(`storage error: ${reason}`);
}

interface LoadedConfig {
  readonly raw: unknown;
  readonly scripts?: readonly XmlScriptBody[];
}

async function loadConfigCatching(configPath: string): Promise<LoadedConfig> {
  try {
    if (detectFormat(configPath) === "xml") {
      const application = await loadXmlApplication(configPath);
      return { raw: application.config, scripts: application.scripts };
    }

    return { raw: await loadConfig(configPath) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SpecError(`cannot load config "${configPath}": ${reason}`);
  }
}

interface FailureOptions {
  stderr: Sink;
  hooks: readonly ResolvedHook[];
  context: Context | undefined;
  usage: string;
  verbose: boolean;
  quiet: boolean;
  cwd: string;
  specPath: string;
  variables: Readonly<Record<string, JsonValue>>;
}

async function reportFailure(
  error: unknown,
  options: FailureOptions,
): Promise<number> {
  let exitCode = error instanceof CliError ? error.exitCode : 1;
  let message = error instanceof Error ? error.message : String(error);

  const context =
    options.context ??
    createContext({
      command: "",
      variables: options.variables,
      cwd: options.cwd,
      specPath: options.specPath,
      verbose: options.verbose,
      quiet: options.quiet,
      storages: {},
      log: (level, text) => options.stderr.write(`${level}: ${text}\n`),
    });

  const override = await runErrorHooks(options.hooks, {
    ...context,
    error: error instanceof Error ? error : new Error(message),
    exitCode,
  });

  if (override?.message !== undefined) {
    message = override.message;
  }
  if (override?.exitCode !== undefined) {
    exitCode = override.exitCode;
  }

  options.stderr.write(`error: ${message}\n`);

  if (error instanceof UsageError) {
    const usage = error.usage ?? options.usage;
    if (usage !== undefined) {
      options.stderr.write(`Usage: ${usage}\n`);
    }
  }

  if (
    options.verbose &&
    error instanceof Error &&
    !(error instanceof CliError) &&
    error.stack !== undefined
  ) {
    options.stderr.write(`${error.stack}\n`);
  }

  return exitCode;
}

type PathResolution =
  | {
      kind: "help";
      path: string[];
      node: CommandSpec | undefined;
      verbose: boolean;
      quiet: boolean;
    }
  | { kind: "version"; verbose: boolean; quiet: boolean }
  | {
      kind: "run";
      path: string[];
      node: CommandSpec;
      rest: string[];
      verbose: boolean;
      quiet: boolean;
    };

/**
 * Идёт по дереву команд, пропуская глобальные флаги.
 * Возвращает листовую команду, запрос справки/версии или ошибку.
 */
function resolvePath(config: CliConfig, argv: readonly string[]): PathResolution {
  let level: Record<string, CommandSpec> = config.commands;
  let node: CommandSpec | undefined;
  const path: string[] = [];
  let verbose = false;
  let quiet = false;
  let index = 0;

  while (true) {
    while (index < argv.length) {
      const token = argv[index]!;

      if (token === "-v" || token === "--verbose") {
        verbose = true;
        index += 1;
        continue;
      }

      if (token === "-q" || token === "--quiet") {
        quiet = true;
        index += 1;
        continue;
      }

      break;
    }

    const token = argv[index];
    const usage = node === undefined ? topUsage(config) : usageFor(config, path, node);

    if (token === undefined) {
      throw new UsageError(
        path.length === 0
          ? "missing command"
          : `missing subcommand for "${path.join(" ")}"`,
        usage,
      );
    }

    if (token === "-h" || token === "--help") {
      return { kind: "help", path, node, verbose, quiet };
    }

    if (token === "-V" || token === "--version") {
      return { kind: "version", verbose, quiet };
    }

    if (token.startsWith("-")) {
      throw new UsageError(`unknown option '${token}'`, usage);
    }

    const match = findInLevel(level, token);

    if (match === undefined) {
      throw new UsageError(
        path.length === 0
          ? `unknown command "${token}"`
          : `unknown subcommand "${token}" for "${path.join(" ")}"`,
        usage,
      );
    }

    path.push(match.name);
    node = match.command;
    index += 1;

    if (node.commands !== undefined) {
      level = node.commands;
      continue;
    }

    return {
      kind: "run",
      path,
      node,
      rest: argv.slice(index),
      verbose,
      quiet,
    };
  }
}

function findInLevel(
  level: Record<string, CommandSpec>,
  token: string,
): { name: string; command: CommandSpec } | undefined {
  const direct = level[token];

  if (direct !== undefined) {
    return { name: token, command: direct };
  }

  for (const [name, command] of Object.entries(level)) {
    if (command.aliases?.includes(token) === true) {
      return { name, command };
    }
  }

  return undefined;
}

function hasHelpFlag(tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (token === "--") {
      return false;
    }
    if (token === "--help" || token === "-h") {
      return true;
    }
  }

  return false;
}

function hasVersionFlag(tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (token === "--") {
      return false;
    }
    if (token === "--version" || token === "-V") {
      return true;
    }
  }

  return false;
}

function normalizeExitCode(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(255, Math.max(0, Math.trunc(value)));
}
