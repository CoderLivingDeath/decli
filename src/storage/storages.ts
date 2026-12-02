import {
  appendFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, extname } from "node:path";
import type {
  CustomStorageSpec,
  JsonValue,
  LogFormat,
  StorageFormat,
  StorageKind,
  StorageSpec,
  StorageType,
  TempStorageSpec,
} from "../config/schema";
import type { HandlerRegistry } from "../runtime/handlers";
import type { Context, LogLevel } from "../runtime/types";
import {
  ensureTrailingNewline,
  isDirectory,
  parseContent,
  pathExists,
  readText,
  removePath,
  serializeContent,
  writeText,
  writeTextAtomic,
} from "./content";
import { parseEnv, serializeEnv } from "./env";
import { StorageError } from "./errors";
import type {
  ConfigStorageHandle,
  CustomStorageHandle,
  EnvStorageHandle,
  LogStorageHandle,
  StorageHandle,
  StorageValidationIssue,
  StorageValidationResult,
  StorageValidator,
  TempStorageHandle,
} from "./types";

interface StorageInit {
  name: string;
  path: string;
  handlerRegistry: HandlerRegistry;
}

export abstract class BaseStorage<TSpec extends StorageSpec = StorageSpec>
  implements StorageHandle
{
  abstract readonly type: StorageType;
  readonly name: string;
  readonly path: string;
  readonly kind: StorageKind;
  protected readonly handlerRegistry: HandlerRegistry;
  protected readonly spec: TSpec;
  private _created = false;
  private ready = false;
  private context: Context | undefined;

  constructor(init: StorageInit, spec: TSpec, kind: StorageKind) {
    this.name = init.name;
    this.path = init.path;
    this.handlerRegistry = init.handlerRegistry;
    this.spec = spec;
    this.kind = kind;
  }

  get createdByRunner(): boolean {
    return this._created;
  }

  protected markCreated(): void {
    this._created = true;
  }

  setContext(context: Context | undefined): void {
    this.context = context;
  }

  async exists(): Promise<boolean> {
    return pathExists(this.path);
  }

  async preflight(): Promise<StorageValidationResult> {
    if (!(await this.exists())) {
      if (this.spec.required && this.spec.create === "never") {
        return failure(`${this.name}: storage does not exist at ${this.path}`);
      }

      return { ok: true, issues: [] };
    }

    return this.checkKind();
  }

  async ensure(context?: Context): Promise<void> {
    if (this.ready) {
      return;
    }

    const effective = context ?? this.context;

    if (!(await this.exists())) {
      if (this.spec.create === "never") {
        throw new StorageError(
          this.name,
          `storage "${this.name}" does not exist at ${this.path}`,
          { path: this.path },
        );
      }

      this.markCreated();
      await this.create();
    }

    const kind = await this.checkKind();

    if (!kind.ok) {
      throw new StorageError(
        this.name,
        kind.issues.map((issue) => issue.message).join("; "),
        { path: this.path },
      );
    }

    const issues = await this.validateContent(effective);

    if (issues.length > 0) {
      throw new StorageError(
        this.name,
        issues.map((issue) => issue.message).join("; "),
        { path: this.path },
      );
    }

    this.ready = true;
  }

  async validate(context?: Context): Promise<StorageValidationResult> {
    if (!(await this.exists())) {
      return failure(`${this.name}: storage does not exist at ${this.path}`);
    }

    const kind = await this.checkKind();

    if (!kind.ok) {
      return kind;
    }

    const issues = await this.validateContent(context ?? this.context);
    return issues.length === 0 ? { ok: true, issues: [] } : { ok: false, issues };
  }

  async remove(): Promise<void> {
    if (!this._created) {
      return;
    }

    await removePath(this.path, this.kind);
    this._created = false;
    this.ready = false;
  }

  protected abstract create(): Promise<void>;

  protected abstract validateContent(
    context?: Context,
  ): Promise<StorageValidationIssue[]>;

  protected async checkKind(): Promise<StorageValidationResult> {
    const directory = await isDirectory(this.path);

    if (this.kind === "dir" && !directory) {
      return failure(`${this.name}: expected a directory at ${this.path}`);
    }

    if (this.kind === "file" && directory) {
      return failure(`${this.name}: expected a file at ${this.path}`);
    }

    return { ok: true, issues: [] };
  }

  protected async validateWithHandler(
    value: JsonValue,
    context?: Context,
  ): Promise<StorageValidationIssue[]> {
    if (this.spec.validate === undefined) {
      return [];
    }

    if (context === undefined) {
      return [
        {
          path: "",
          message: `storage "${this.name}" validator requires a context`,
        },
      ];
    }

    const validator = (await this.handlerRegistry.resolve(
      this.spec.validate,
    )) as unknown as StorageValidator;

    try {
      const outcome = await validator(value, context);

      if (typeof outcome === "string" && outcome.length > 0) {
        return [{ path: "", message: outcome }];
      }

      if (Array.isArray(outcome)) {
        return outcome;
      }

      return [];
    } catch (error) {
      return [
        {
          path: "",
          message: error instanceof Error ? error.message : String(error),
        },
      ];
    }
  }
}

export class ConfigStorageImpl
  extends BaseStorage<Extract<StorageSpec, { type: "config" }>>
  implements ConfigStorageHandle
{
  readonly type = "config" as const;
  readonly format: StorageFormat;

  constructor(
    init: StorageInit,
    spec: Extract<StorageSpec, { type: "config" }>,
  ) {
    super(init, spec, "file");

    const format = spec.format ?? detectedFormat(init.path);

    if (format === undefined) {
      throw new StorageError(
        init.name,
        `cannot determine format for "${init.path}", set "format" explicitly`,
        { path: init.path },
      );
    }

    this.format = format;
  }

  async read(context?: Context): Promise<JsonValue> {
    await this.ensure(context);

    try {
      return parseContent(this.format, await readText(this.path));
    } catch (error) {
      throw new StorageError(this.name, `cannot read ${this.path}`, {
        path: this.path,
        cause: error,
      });
    }
  }

  async write(value: JsonValue, context?: Context): Promise<void> {
    await this.ensure(context);

    try {
      await writeTextAtomic(this.path, serializeContent(this.format, value));
    } catch (error) {
      throw new StorageError(this.name, `cannot write ${this.path}`, {
        path: this.path,
        cause: error,
      });
    }
  }

  protected async create(): Promise<void> {
    const initial = this.spec.initial ?? {};
    await writeTextAtomic(this.path, serializeContent(this.format, initial));
  }

  protected async validateContent(
    context?: Context,
  ): Promise<StorageValidationIssue[]> {
    let value: JsonValue;

    try {
      value = parseContent(this.format, await readText(this.path));
    } catch (error) {
      return [
        {
          path: "",
          message: `cannot parse ${this.path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ];
    }

    return this.validateWithHandler(value, context);
  }
}

export class EnvStorageImpl
  extends BaseStorage<Extract<StorageSpec, { type: "env" }>>
  implements EnvStorageHandle
{
  readonly type = "env" as const;

  constructor(
    init: StorageInit,
    spec: Extract<StorageSpec, { type: "env" }>,
  ) {
    super(init, spec, "file");
  }

  async read(context?: Context): Promise<Record<string, string>> {
    await this.ensure(context);
    return this.readParsed();
  }

  async write(value: Record<string, string>, context?: Context): Promise<void> {
    await this.ensure(context);
    await writeTextAtomic(this.path, serializeEnv(value));
  }

  async get(key: string, context?: Context): Promise<string | undefined> {
    return (await this.read(context))[key];
  }

  async requireKeys(keys?: readonly string[]): Promise<void> {
    const values = await this.read();
    const missing = (keys ?? this.spec.requiredKeys ?? []).filter(
      (key) => values[key] === undefined,
    );

    if (missing.length > 0) {
      throw new StorageError(
        this.name,
        `missing required env keys: ${missing.join(", ")}`,
        { path: this.path },
      );
    }
  }

  protected async create(): Promise<void> {
    await writeTextAtomic(this.path, serializeEnv(this.spec.initial ?? {}));
  }

  protected async validateContent(
    context?: Context,
  ): Promise<StorageValidationIssue[]> {
    let values: Record<string, string>;

    try {
      values = await this.readParsed();
    } catch (error) {
      return [
        {
          path: "",
          message: `cannot parse ${this.path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ];
    }

    const missing = (this.spec.requiredKeys ?? []).filter(
      (key) => values[key] === undefined,
    );
    const issues = missing.map((key) => ({
      path: key,
      message: `missing required env key "${key}"`,
    }));

    return [...issues, ...(await this.validateWithHandler(values, context))];
  }

  private async readParsed(): Promise<Record<string, string>> {
    try {
      return parseEnv(await readText(this.path));
    } catch (error) {
      throw new StorageError(this.name, `cannot read ${this.path}`, {
        path: this.path,
        cause: error,
      });
    }
  }
}

export class LogStorageImpl
  extends BaseStorage<Extract<StorageSpec, { type: "log" }>>
  implements LogStorageHandle
{
  readonly type = "log" as const;
  readonly format: LogFormat;
  readonly level: LogLevel;
  readonly sink: boolean;

  constructor(
    init: StorageInit,
    spec: Extract<StorageSpec, { type: "log" }>,
  ) {
    super(init, spec, "file");
    this.format = spec.format;
    this.level = spec.level;
    this.sink = spec.sink;
  }

  write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (!this.enabled(level)) {
      return;
    }

    try {
      if (!existsSync(this.path)) {
        if (this.spec.create === "never") {
          throw new StorageError(
            this.name,
            `storage "${this.name}" does not exist at ${this.path}`,
            { path: this.path },
          );
        }

        mkdirSync(dirname(this.path), { recursive: true });
        writeFileSync(this.path, "", "utf8");
        this.markCreated();
      }

      const line =
        this.format === "jsonl"
          ? JSON.stringify({
              time: new Date().toISOString(),
              level,
              message,
              ...meta,
            })
          : `${level}: ${message}`;

      appendFileSync(this.path, ensureTrailingNewline(line), "utf8");
    } catch (error) {
      if (error instanceof StorageError) {
        throw error;
      }

      throw new StorageError(this.name, `cannot write ${this.path}`, {
        path: this.path,
        cause: error,
      });
    }
  }

  async append(text: string): Promise<void> {
    await this.ensure();
    await appendFile(this.path, ensureTrailingNewline(text), "utf8");
  }

  protected async create(): Promise<void> {
    await writeText(this.path, "");
  }

  protected async validateContent(
    context?: Context,
  ): Promise<StorageValidationIssue[]> {
    let text: string;

    try {
      text = await readText(this.path);
    } catch (error) {
      return [
        {
          path: "",
          message: `cannot read ${this.path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ];
    }

    return this.validateWithHandler(text, context);
  }

  private enabled(level: LogLevel): boolean {
    return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[this.level];
  }
}

export class FileStorageImpl<
  T extends "custom" | "temp",
  TSpec extends CustomStorageSpec | TempStorageSpec,
> extends BaseStorage<TSpec> {
  readonly type: T;
  readonly format?: StorageFormat;

  constructor(type: T, init: StorageInit, spec: TSpec) {
    super(init, spec, spec.kind);
    this.type = type;
    this.format =
      spec.kind === "dir"
        ? undefined
        : "format" in spec
          ? spec.format
          : undefined;
  }

  async read(context?: Context): Promise<JsonValue> {
    await this.ensure(context);

    if (this.kind === "dir") {
      throw new StorageError(this.name, `storage "${this.name}" is a directory`, {
        path: this.path,
      });
    }

    return this.format === undefined
      ? readText(this.path)
      : parseContent(this.format, await readText(this.path));
  }

  async write(value: JsonValue, context?: Context): Promise<void> {
    await this.ensure(context);

    if (this.kind === "dir") {
      throw new StorageError(this.name, `storage "${this.name}" is a directory`, {
        path: this.path,
      });
    }

    if (this.format !== undefined) {
      await writeTextAtomic(this.path, serializeContent(this.format, value));
      return;
    }

    if (typeof value !== "string") {
      throw new StorageError(
        this.name,
        `storage "${this.name}" has no format, expected a string value`,
        { path: this.path },
      );
    }

    await writeTextAtomic(this.path, value);
  }

  protected async create(): Promise<void> {
    if (this.kind === "dir") {
      await mkdir(this.path, { recursive: true });
      return;
    }

    const initial = this.spec.initial;
    const text =
      this.format !== undefined
        ? serializeContent(this.format, initial ?? {})
        : typeof initial === "string"
          ? initial
          : "";

    await writeTextAtomic(this.path, text);
  }

  protected async validateContent(
    context?: Context,
  ): Promise<StorageValidationIssue[]> {
    if (this.kind === "dir") {
      return [];
    }

    let text: string;

    try {
      text = await readText(this.path);
    } catch (error) {
      return [
        {
          path: "",
          message: `cannot read ${this.path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ];
    }

    if (this.format === undefined) {
      return this.validateWithHandler(text, context);
    }

    let value: JsonValue;

    try {
      value = parseContent(this.format, text);
    } catch (error) {
      return [
        {
          path: "",
          message: `cannot parse ${this.path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ];
    }

    return this.validateWithHandler(value, context);
  }
}

export class CustomStorageImpl
  extends FileStorageImpl<"custom", CustomStorageSpec>
  implements CustomStorageHandle
{
  constructor(init: StorageInit, spec: CustomStorageSpec) {
    super("custom", init, spec);
  }
}

export class TempStorageImpl
  extends FileStorageImpl<"temp", TempStorageSpec>
  implements TempStorageHandle
{
  constructor(init: StorageInit, spec: TempStorageSpec) {
    super("temp", init, spec);
  }
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function detectedFormat(path: string): StorageFormat | undefined {
  switch (extname(path).toLowerCase()) {
    case ".json":
      return "json";
    case ".toml":
      return "toml";
    case ".yaml":
    case ".yml":
      return "yaml";
    default:
      return undefined;
  }
}

function failure(message: string): StorageValidationResult {
  return { ok: false, issues: [{ path: "", message }] };
}
