import type { CommandSpec, OptionSpec } from "@decli/schema";
import { UsageError } from "./errors";
import { t, type Locale } from "./i18n";

export type RawOption = string[] | boolean;

export interface GlobalFlags {
  verbose: boolean;
  quiet: boolean;
  dryRun: boolean;
}

export interface RawArguments {
  positionals: string[];
  options: Map<string, RawOption>;
  globals: GlobalFlags;
}

const GLOBAL_SHORT = new Map<string, keyof GlobalFlags>([
  ["v", "verbose"],
  ["q", "quiet"],
]);

const GLOBAL_LONG = new Map<string, keyof GlobalFlags>([
  ["verbose", "verbose"],
  ["quiet", "quiet"],
  ["dry-run", "dryRun"],
]);

/**
 * Разбирает argv, не зная типов: только сопоставление токенов с опциями.
 * Глобальные `-v/-q/--dry-run` распознаются в любом месте до `--`.
 */
export function parseArguments(
  command: CommandSpec,
  tokens: readonly string[],
  initialGlobals: GlobalFlags = { verbose: false, quiet: false, dryRun: false },
  locale: Locale = "en",
): RawArguments {
  const byShort = new Map<string, OptionSpec>();
  const byLong = new Map<string, OptionSpec>();

  for (const option of command.options ?? []) {
    if (option.short !== undefined) {
      byShort.set(option.short, option);
    }
    if (option.long !== undefined) {
      byLong.set(option.long, option);
    }
  }

  const globals: GlobalFlags = { ...initialGlobals };
  const positionals: string[] = [];
  const options = new Map<string, RawOption>();
  let index = 0;

  const store = (option: OptionSpec, value: string | boolean): void => {
    if (typeof value === "boolean") {
      options.set(option.name, value);
      return;
    }

    const current = options.get(option.name);
    if (Array.isArray(current)) {
      current.push(value);
    } else {
      options.set(option.name, [value]);
    }
  };

  const takeValue = (flag: string): string => {
    const value = tokens[index];
    if (value === undefined) {
      throw new UsageError(t(locale, "optionRequiresValue", flag));
    }
    index += 1;
    return value;
  };

  while (index < tokens.length) {
    const token = tokens[index]!;
    index += 1;

    if (token === "--") {
      positionals.push(...tokens.slice(index));
      break;
    }

    if (token.startsWith("--")) {
      const body = token.slice(2);
      const equals = body.indexOf("=");
      const name = equals >= 0 ? body.slice(0, equals) : body;
      const inline = equals >= 0 ? body.slice(equals + 1) : undefined;

      const global = GLOBAL_LONG.get(name);

      if (global !== undefined) {
        if (inline !== undefined) {
          throw new UsageError(t(locale, "optionNoValue", `--${name}`));
        }
        globals[global] = true;
        continue;
      }

      let option = byLong.get(name);
      let negated = false;

      if (option === undefined && name.startsWith("no-")) {
        option = byLong.get(name.slice(3));
        negated = true;
      }

      if (option === undefined) {
        throw new UsageError(t(locale, "unknownOption", `--${name}`));
      }

      if (negated) {
        if (option.type !== "boolean") {
          throw new UsageError(t(locale, "optionCannotBeNegated", `--${name}`));
        }
        if (inline !== undefined) {
          throw new UsageError(t(locale, "optionNoValue", `--${name}`));
        }
        store(option, false);
        continue;
      }

      if (option.type === "boolean") {
        if (inline !== undefined) {
          throw new UsageError(t(locale, "optionNoValue", `--${name}`));
        }
        store(option, true);
        continue;
      }

      const value = inline ?? takeValue(`--${name}`);
      store(option, value);
      continue;
    }

    if (token.startsWith("-") && token.length > 1 && !isNegativeNumber(token, byShort)) {
      const cluster = token.slice(1);

      for (let offset = 0; offset < cluster.length; offset += 1) {
        const char = cluster[offset]!;
        const global = GLOBAL_SHORT.get(char);

        if (global !== undefined) {
          globals[global] = true;
          continue;
        }

        const option = byShort.get(char);

        if (option === undefined) {
          throw new UsageError(t(locale, "unknownOption", `-${char}`));
        }

        if (option.type === "boolean") {
          store(option, true);
          continue;
        }

        const attached = cluster.slice(offset + 1);
        const value = attached.length > 0 ? attached : takeValue(`-${char}`);
        store(option, value);
        break;
      }

      continue;
    }

    positionals.push(token);
  }

  return { positionals, options, globals };
}

function isNegativeNumber(
  token: string,
  byShort: Map<string, OptionSpec>,
): boolean {
  if (!/^-\d/.test(token)) {
    return false;
  }

  // `-5` — позиционное значение, если `5` не объявлен как флаг.
  return !byShort.has(token[1]!);
}
