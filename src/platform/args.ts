import { UsageError } from "./errors";

export interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | true>;
  multi: Map<string, string[]>;
}

export interface ParseOptions {
  booleans?: readonly string[];
  multi?: readonly string[];
}

export function parseArgs(argv: readonly string[], options: ParseOptions = {}): ParsedArgs {
  const booleans = new Set(options.booleans ?? []);
  const multi = new Set(options.multi ?? []);
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  const multiple = new Map<string, string[]>();
  let rest = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (rest) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      rest = true;
      continue;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const withoutPrefix = token.slice(2);
    const equals = withoutPrefix.indexOf("=");
    const name = equals === -1 ? withoutPrefix : withoutPrefix.slice(0, equals);
    const inline = equals === -1 ? undefined : withoutPrefix.slice(equals + 1);

    if (name.length === 0) {
      throw new UsageError("invalid option '--'");
    }

    if (booleans.has(name)) {
      flags.set(name, true);
      continue;
    }

    let value: string;
    if (inline !== undefined) {
      value = inline;
    } else {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new UsageError(`option '--${name}' requires a value`);
      }
      value = next;
      index += 1;
    }

    if (multi.has(name)) {
      const values = multiple.get(name) ?? [];
      values.push(value);
      multiple.set(name, values);
    } else {
      flags.set(name, value);
    }
  }

  return { positionals, flags, multi: multiple };
}

export function stringFlag(args: ParsedArgs, name: string): string | undefined {
  const value = args.flags.get(name);
  if (value === undefined) {
    return undefined;
  }
  if (value === true) {
    throw new UsageError(`option '--${name}' requires a value`);
  }
  return value;
}

export function boolFlag(args: ParsedArgs, name: string): boolean {
  return args.flags.get(name) === true;
}

export function multiFlag(args: ParsedArgs, name: string): string[] {
  return args.multi.get(name) ?? [];
}
