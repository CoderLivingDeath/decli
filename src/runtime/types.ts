import type { JsonValue } from "../config/schema";
import type { Storage } from "../storage/types";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type OptionValue = JsonValue | JsonValue[] | undefined;

export interface Context {
  readonly command: string;
  readonly variables: Readonly<Record<string, JsonValue>>;
  readonly cwd: string;
  readonly specPath: string;
  readonly verbose: boolean;
  readonly quiet: boolean;
  readonly storages: Readonly<Record<string, Storage>>;
  log(level: LogLevel, message: string): void;
}

export interface RunContext extends Context {
  readonly args: readonly JsonValue[];
  readonly namedArgs: Readonly<Record<string, JsonValue>>;
  readonly options: Readonly<Record<string, OptionValue>>;
}

export type Handler = (ctx: RunContext) => void | number | Promise<void | number>;
export type Validator = (
  value: JsonValue,
  context: Context,
) => void | string | Promise<void | string>;
export type CommandValidator = (
  ctx: RunContext,
) => void | string | Promise<void | string>;

export interface Sink {
  write(chunk: string): void;
}
