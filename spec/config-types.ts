/**
 * Публичные типы конфигурации decli (TS-вариант).
 *
 * Семантика полей совпадает с JSON-форматом (specVersion: 1),
 * но обработчики можно передавать функциями, а не строками-ссылками.
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type LogLevel = "debug" | "info" | "warn" | "error";
export type ValueType = "string" | "int" | "float" | "boolean" | "path" | "json";

/** Значение опции в контексте: скаляр, массив (repeatable) или отсутствие. */
export type OptionValue = JsonValue | JsonValue[] | undefined;

export interface Context {
  readonly command: string;
  readonly variables: Readonly<Record<string, JsonValue>>;
  readonly cwd: string;
  readonly specPath: string;
  readonly verbose: boolean;
  readonly quiet: boolean;
  log(level: LogLevel, message: string): void;
}

export interface RunContext extends Context {
  /** Позиционные аргументы в порядке объявления. */
  readonly args: readonly JsonValue[];
  /** Позиционные аргументы по именам. */
  readonly namedArgs: Readonly<Record<string, JsonValue>>;
  /** Опции по именам. */
  readonly options: Readonly<Record<string, OptionValue>>;
}

export type Handler = (ctx: RunContext) => void | number | Promise<void | number>;
export type Validator = (value: JsonValue, ctx: Context) => void | string | Promise<void | string>;
export type CommandValidator = (ctx: RunContext) => void | string | Promise<void | string>;

/** Ссылка на обработчик в стиле JSON-формата. */
export type HandlerRef = `./${string}#${string}` | `../${string}#${string}`;

/** Ссылка на скрипт внутри `.decli.xml`: `script:<id>#<export>`. */
export type ScriptRef = `script:${string}#${string}`;

export type HandlerTarget = Handler | HandlerRef | ScriptRef;

export interface ArgSpec {
  name: string;
  type: ValueType;
  description: string;
  required?: boolean;
  default?: JsonValue;
  choices?: JsonValue[];
  variadic?: boolean;
  secret?: boolean;
  validate?: Validator | HandlerRef;
}

export interface OptionSpec {
  name: string;
  type: ValueType;
  description: string;
  short?: string;
  long?: string;
  required?: boolean;
  default?: JsonValue;
  choices?: JsonValue[];
  repeatable?: boolean;
  env?: string;
  secret?: boolean;
  validate?: Validator | HandlerRef;
}

export type StorageType = "config" | "env" | "log" | "temp" | "custom";
export type StorageBase = "app" | "cwd" | "config" | "temp";
export type StorageCreate = "never" | "onLoad" | "onRun" | "onAccess";
export type StorageCleanup = "never" | "always" | "onSuccess" | "onError";
export type StorageFormat = "json" | "toml" | "yaml";
export type StorageKind = "file" | "dir";
export type LogFormat = "text" | "jsonl";

export interface StorageSpecBase {
  $comment?: string;
  base?: StorageBase;
  create?: StorageCreate;
  cleanup?: StorageCleanup;
  required?: boolean;
  validate?: Validator | HandlerRef;
}

export interface ConfigStorageSpec extends StorageSpecBase {
  type: "config";
  format?: StorageFormat;
  path: string;
  initial?: JsonValue;
}

export interface EnvStorageSpec extends StorageSpecBase {
  type: "env";
  path: string;
  requiredKeys?: string[];
  initial?: Record<string, string>;
}

export interface LogStorageSpec extends StorageSpecBase {
  type: "log";
  path: string;
  format?: LogFormat;
  level?: LogLevel;
  sink?: boolean;
}

export interface TempStorageSpec extends StorageSpecBase {
  type: "temp";
  path?: string;
  kind?: StorageKind;
  prefix?: string;
  initial?: JsonValue;
}

export interface CustomStorageSpec extends StorageSpecBase {
  type: "custom";
  path: string;
  kind?: StorageKind;
  format?: StorageFormat;
  initial?: JsonValue;
}

export type StorageSpec =
  | ConfigStorageSpec
  | EnvStorageSpec
  | LogStorageSpec
  | TempStorageSpec
  | CustomStorageSpec;

export interface CommandSpec {
  description: string;
  handler?: HandlerTarget;
  validate?: CommandValidator | HandlerRef;
  commands?: Record<string, CommandSpec>;
  aliases?: string[];
  args?: ArgSpec[];
  options?: OptionSpec[];
  examples?: string[];
  hidden?: boolean;
  deprecated?: string;
}

export type HookEvent =
  | "beforeParse"
  | "afterParse"
  | "beforeRun"
  | "afterRun"
  | "help"
  | "log"
  | "onError";

export type LifecycleHook = (ctx: Context) => void | Promise<void>;

export type HelpHook = (
  ctx: Context & { command?: string; error?: string },
) => string | Promise<string>;

export type LogHook = (
  ctx: Context & { level: LogLevel; message: string },
) => void | false | Promise<void | false>;

export interface ErrorOverride {
  message?: string;
  exitCode?: number;
}

export type ErrorHook = (
  ctx: Context & { error: Error; exitCode: number },
) => void | ErrorOverride | Promise<void | ErrorOverride>;

/** Размеченное объединение: `event` определяет сигнатуру обработчика. */
export type HookSpec =
  | { event: "help"; handler: HelpHook; priority?: number }
  | { event: "log"; handler: LogHook; priority?: number }
  | { event: "onError"; handler: ErrorHook; priority?: number }
  | {
      event: "beforeParse" | "afterParse" | "beforeRun" | "afterRun";
      handler: LifecycleHook;
      priority?: number;
    };

export type BundleFormat = "esm" | "cjs";
export type BundlePlatform = "node" | "bun" | "deno" | "neutral";
export type AssetLoader = "text" | "json" | "dataurl" | "base64" | "file";

/** Сборка всех обработчиков в один минифицированный файл. */
export interface BundleSpec {
  output?: string;
  format?: BundleFormat;
  platform?: BundlePlatform;
  target?: string;
  minify?: boolean;
  sourcemap?: boolean | "inline" | "external";
  embedSpec?: boolean;
  legalComments?: "none" | "inline" | "eof";
  external?: string[];
  define?: Record<string, string>;
  include?: string[];
  assets?: Record<string, AssetLoader>;
}

export interface CliConfig {
  specVersion: 1;
  name: string;
  version?: string;
  description?: string;
  variables?: Record<string, JsonValue>;
  storages?: Record<string, StorageSpec>;
  commands: Record<string, CommandSpec>;
  hooks?: HookSpec[];
  bundle?: BundleSpec;
}

/** Тождественная функция: сохраняет литеральные типы и даёт автодополнение. */
export function defineConfig(config: CliConfig): CliConfig {
  return config;
}
