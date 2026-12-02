import type { JsonValue } from "../config/schema";
import type { Storage } from "../storage/types";
import type { Context, LogLevel, OptionValue, RunContext } from "./types";

export interface ContextInit {
  command: string;
  variables: Readonly<Record<string, JsonValue>>;
  cwd: string;
  specPath: string;
  verbose: boolean;
  quiet: boolean;
  storages: Readonly<Record<string, Storage>>;
  log(level: LogLevel, message: string): void;
}

export interface BoundValues {
  args: JsonValue[];
  namedArgs: Record<string, JsonValue>;
  options: Record<string, OptionValue>;
}

export function createContext(init: ContextInit): Context {
  return Object.freeze({ ...init });
}

export function createRunContext(base: Context, bound: BoundValues): RunContext {
  return Object.freeze({
    ...base,
    args: Object.freeze([...bound.args]),
    namedArgs: Object.freeze({ ...bound.namedArgs }),
    options: Object.freeze({ ...bound.options }),
  });
}
