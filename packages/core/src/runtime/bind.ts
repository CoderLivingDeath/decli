import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  CommandSpec,
  JsonValue,
  OptionSpec,
  ValueType,
} from "@decli/schema";
import { UsageError } from "./errors";
import { t, type Locale } from "./i18n";
import type { RawArguments } from "./parse";
import type { OptionValue } from "./types";

export interface BoundCommand {
  args: JsonValue[];
  namedArgs: Record<string, JsonValue>;
  options: Record<string, OptionValue>;
}

export interface BindOptions {
  command: CommandSpec;
  raw: RawArguments;
  cwd: string;
  env: Record<string, string | undefined>;
  usage: string;
  locale?: Locale;
}

interface TypeSpec {
  type: ValueType;
  choices?: JsonValue[];
}

export function bindCommand(options: BindOptions): BoundCommand {
  const { command, raw, cwd, env, usage } = options;
  const locale = options.locale ?? "en";

  const args: JsonValue[] = [];
  const namedArgs: Record<string, JsonValue> = {};
  const positionals = [...raw.positionals];
  let cursor = 0;

  for (const spec of command.args ?? []) {
    const label = `<${spec.name}>`;

    if (spec.variadic === true) {
      const rest = positionals.slice(cursor);
      cursor = positionals.length;

      if (rest.length === 0) {
        if (spec.required === true) {
          throw new UsageError(
            t(locale, "missingRequiredArgument", label),
            usage,
          );
        }
        const value = (spec.default as JsonValue | undefined) ?? [];
        args.push(value);
        namedArgs[spec.name] = value;
        continue;
      }

      const value = rest.map((item) => coerce(item, spec, label, cwd, locale));
      args.push(value);
      namedArgs[spec.name] = value;
      continue;
    }

    const rawValue = positionals[cursor];

    if (rawValue !== undefined) {
      cursor += 1;
      const value = coerce(rawValue, spec, label, cwd, locale);
      args.push(value);
      namedArgs[spec.name] = value;
      continue;
    }

    if (spec.required === true) {
      throw new UsageError(
        t(locale, "missingRequiredArgument", label),
        usage,
      );
    }

    if (spec.default !== undefined) {
      args.push(spec.default);
      namedArgs[spec.name] = spec.default;
    }
  }

  if (cursor < positionals.length) {
    throw new UsageError(
      t(locale, "unexpectedArgument", positionals[cursor]!),
      usage,
    );
  }

  const boundOptions: Record<string, OptionValue> = {};

  for (const spec of command.options ?? []) {
    const label = spec.long !== undefined ? `--${spec.long}` : `-${spec.short}`;
    const rawValue = raw.options.get(spec.name);
    let value: OptionValue;

    if (rawValue === true || rawValue === false) {
      value = rawValue;
    } else if (Array.isArray(rawValue)) {
      if (spec.type === "boolean") {
        value = true;
      } else if (spec.repeatable === true) {
        value = rawValue.map((item) => coerce(item, spec, label, cwd, locale));
      } else {
        if (rawValue.length > 1) {
          throw new UsageError(t(locale, "optionOnlyOnce", label), usage);
        }
        value = coerce(rawValue[0]!, spec, label, cwd, locale);
      }
    } else {
      const envName = spec.env;
      const envValue = envName !== undefined ? env[envName] : undefined;

      if (envValue !== undefined) {
        value = coerce(envValue, spec, `env ${envName}`, cwd, locale);
      } else if (spec.default !== undefined) {
        value = spec.default;
      } else {
        value = undefined;
      }
    }

    if (spec.required === true && value === undefined) {
      throw new UsageError(t(locale, "missingRequiredOption", label), usage);
    }

    boundOptions[spec.name] = value;
  }

  return { args, namedArgs, options: boundOptions };
}

function coerce(
  raw: string,
  spec: TypeSpec,
  label: string,
  cwd: string,
  locale: Locale,
): JsonValue {
  let value: JsonValue;

  switch (spec.type) {
    case "int": {
      if (!/^[+-]?\d+$/.test(raw)) {
        throw invalidValue(label, spec.type, raw, locale);
      }
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed)) {
        throw invalidValue(label, spec.type, raw, locale);
      }
      value = parsed;
      break;
    }

    case "float": {
      if (raw.trim() === "") {
        throw invalidValue(label, spec.type, raw, locale);
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) {
        throw invalidValue(label, spec.type, raw, locale);
      }
      value = parsed;
      break;
    }

    case "boolean": {
      if (raw === "true" || raw === "1") {
        value = true;
      } else if (raw === "false" || raw === "0") {
        value = false;
      } else {
        throw invalidValue(label, spec.type, raw, locale);
      }
      break;
    }

    case "path": {
      value = resolve(cwd, raw);
      break;
    }

    case "json": {
      try {
        value = JSON.parse(raw) as JsonValue;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new UsageError(t(locale, "invalidValueReason", label, reason));
      }
      break;
    }

    case "string": {
      value = raw;
      break;
    }
  }

  if (
    spec.choices !== undefined &&
    !spec.choices.some((choice) => isDeepStrictEqual(choice, value))
  ) {
    throw new UsageError(
      t(
        locale,
        "invalidValueChoice",
        label,
        spec.choices.map(formatChoice).join(", "),
      ),
    );
  }

  return value;
}

function invalidValue(
  label: string,
  type: ValueType,
  raw: string,
  locale: Locale,
): UsageError {
  return new UsageError(t(locale, "invalidValueExpected", label, type, raw));
}

function formatChoice(choice: JsonValue): string {
  return JSON.stringify(choice) ?? String(choice);
}
