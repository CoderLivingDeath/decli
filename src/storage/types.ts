import type {
  JsonValue,
  LogFormat,
  StorageFormat,
  StorageKind,
  StorageType,
} from "../config/schema";
import type { Context, LogLevel } from "../runtime/types";

export interface StorageValidationIssue {
  path: string;
  message: string;
}

export interface StorageValidationResult {
  ok: boolean;
  issues: StorageValidationIssue[];
}

export type StorageValidator = (
  value: JsonValue,
  context: Context,
) => void | string | StorageValidationIssue[] | Promise<void | string | StorageValidationIssue[]>;

export interface StorageHandle {
  readonly name: string;
  readonly type: StorageType;
  readonly kind: StorageKind;
  readonly path: string;
  readonly createdByRunner: boolean;
  exists(): Promise<boolean>;
  preflight(): Promise<StorageValidationResult>;
  ensure(context?: Context): Promise<void>;
  validate(context?: Context): Promise<StorageValidationResult>;
  remove(): Promise<void>;
}

export interface ConfigStorageHandle extends StorageHandle {
  readonly type: "config";
  readonly format: StorageFormat;
  read(context?: Context): Promise<JsonValue>;
  write(value: JsonValue, context?: Context): Promise<void>;
}

export interface EnvStorageHandle extends StorageHandle {
  readonly type: "env";
  read(context?: Context): Promise<Record<string, string>>;
  write(value: Record<string, string>, context?: Context): Promise<void>;
  get(key: string, context?: Context): Promise<string | undefined>;
  requireKeys(keys?: readonly string[]): Promise<void>;
}

export interface LogStorageHandle extends StorageHandle {
  readonly type: "log";
  readonly format: LogFormat;
  readonly level: LogLevel;
  readonly sink: boolean;
  write(
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ): void;
  append(text: string): Promise<void>;
}

export interface TempStorageHandle extends StorageHandle {
  readonly type: "temp";
}

export interface CustomStorageHandle extends StorageHandle {
  readonly type: "custom";
  readonly format?: StorageFormat;
  read(context?: Context): Promise<JsonValue>;
  write(value: JsonValue, context?: Context): Promise<void>;
}

export type Storage =
  | ConfigStorageHandle
  | EnvStorageHandle
  | LogStorageHandle
  | TempStorageHandle
  | CustomStorageHandle;
