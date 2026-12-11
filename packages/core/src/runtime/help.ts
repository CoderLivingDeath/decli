import type {
  ArgSpec,
  CliConfig,
  CommandSpec,
  JsonValue,
  OptionSpec,
} from "@decli/schema";

export function topUsage(config: CliConfig): string {
  return `${config.name} <command> [options]`;
}

export function usageLine(
  config: CliConfig,
  path: readonly string[],
  command: CommandSpec,
): string {
  const parts = [config.name, ...path];

  for (const arg of command.args ?? []) {
    const label = arg.variadic === true ? `${arg.name}...` : arg.name;
    parts.push(arg.required === true ? `<${label}>` : `[${label}]`);
  }

  if ((command.options ?? []).length > 0) {
    parts.push("[options]");
  }

  return parts.join(" ");
}

export function usageFor(
  config: CliConfig,
  path: readonly string[],
  command: CommandSpec,
): string {
  return command.commands !== undefined
    ? `${config.name} ${path.join(" ")} <command> [options]`
    : usageLine(config, path, command);
}

export function renderTopLevel(config: CliConfig): string {
  const lines: string[] = [];

  lines.push(`${config.name}${config.version ? ` ${config.version}` : ""}`);

  if (config.description !== undefined) {
    lines.push("", config.description);
  }

  lines.push("", `Usage: ${topUsage(config)}`);
  lines.push(...renderCommandList(config.commands));
  lines.push(...renderGlobalOptions());

  return lines.join("\n");
}

export function renderGroup(
  config: CliConfig,
  path: readonly string[],
  group: CommandSpec,
): string {
  const lines: string[] = [`Usage: ${usageFor(config, path, group)}`, "", group.description];

  if (group.deprecated !== undefined) {
    lines.push("", `Deprecated: ${group.deprecated}`);
  }

  if (group.aliases !== undefined && group.aliases.length > 0) {
    lines.push("", `Aliases: ${group.aliases.join(", ")}`);
  }

  lines.push(...renderCommandList(group.commands ?? {}));
  lines.push(...renderGlobalOptions());

  return lines.join("\n");
}

export function renderCommand(
  config: CliConfig,
  path: readonly string[],
  command: CommandSpec,
): string {
  const lines: string[] = [`Usage: ${usageLine(config, path, command)}`, "", command.description];

  if (command.deprecated !== undefined) {
    lines.push("", `Deprecated: ${command.deprecated}`);
  }

  if (command.aliases !== undefined && command.aliases.length > 0) {
    lines.push("", `Aliases: ${command.aliases.join(", ")}`);
  }

  const args = command.args ?? [];

  if (args.length > 0) {
    const width = Math.max(...args.map((arg) => arg.name.length));
    lines.push("", "Arguments:");

    for (const arg of args) {
      lines.push(`  ${arg.name.padEnd(width)}  ${describeArg(arg)}`);
    }
  }

  const options = command.options ?? [];
  const rows: Array<[string, string]> = options.map((option) => [
    optionFlags(option),
    describeOption(option),
  ]);

  rows.push(["-h, --help", "Show help"]);

  const width = Math.max(...rows.map(([flags]) => flags.length));
  lines.push("", "Options:");

  for (const [flags, description] of rows) {
    lines.push(`  ${flags.padEnd(width)}  ${description}`);
  }

  if (command.examples !== undefined && command.examples.length > 0) {
    lines.push("", "Examples:");

    for (const example of command.examples) {
      lines.push(`  ${example}`);
    }
  }

  return lines.join("\n");
}

export function runnerHelp(version: string): string {
  return [
    `decli ${version}`,
    "Run a CLI defined by a decli configuration.",
    "",
    "Usage:",
    "  decli <config> <command> [args...] [options...]",
    "  decli build --config <config> [options]",
    "  decli workflow run|resume <workflow-file>",
    "  decli --help | --version",
    "",
    "Config formats: .json, .toml, .yaml/.yml, .ts/.js",
    "",
    "Options:",
    "  -h, --help       Show this help",
    "  -V, --version    Show version",
  ].join("\n");
}

function renderCommandList(commands: Record<string, CommandSpec>): string[] {
  const visible = Object.entries(commands).filter(
    ([, command]) => command.hidden !== true,
  );

  if (visible.length === 0) {
    return [];
  }

  const width = Math.max(...visible.map(([name]) => name.length));
  const lines = ["", "Commands:"];

  for (const [name, command] of visible) {
    lines.push(`  ${name.padEnd(width)}  ${command.description}`);
  }

  return lines;
}

function renderGlobalOptions(): string[] {
  return [
    "",
    "Options:",
    "  -h, --help       Show help",
    "  -V, --version    Show version",
    "  -v, --verbose    Verbose output",
    "  -q, --quiet      Suppress info logs",
  ];
}

function optionFlags(option: OptionSpec): string {
  const names = [
    option.short !== undefined ? `-${option.short}` : "",
    option.long !== undefined ? `--${option.long}` : "",
  ]
    .filter(Boolean)
    .join(", ");

  return option.type === "boolean" ? names : `${names} <${option.type}>`;
}

function describeArg(arg: ArgSpec): string {
  const notes: string[] = [arg.type];

  if (arg.required === true) {
    notes.push("required");
  }
  if (arg.variadic === true) {
    notes.push("variadic");
  }
  if (arg.default !== undefined) {
    notes.push(`default: ${formatValue(arg.default)}`);
  }
  if (arg.choices !== undefined) {
    notes.push(`one of ${arg.choices.map(formatValue).join(" | ")}`);
  }
  if (arg.secret === true) {
    notes.push("secret");
  }

  return `${arg.description} (${notes.join(", ")})`;
}

function describeOption(option: OptionSpec): string {
  const notes: string[] = [];

  if (option.required === true) {
    notes.push("required");
  }
  if (option.default !== undefined) {
    notes.push(`default: ${formatValue(option.default)}`);
  }
  if (option.choices !== undefined) {
    notes.push(`one of ${option.choices.map(formatValue).join(" | ")}`);
  }
  if (option.repeatable === true) {
    notes.push("repeatable");
  }
  if (option.env !== undefined) {
    notes.push(`env: ${option.env}`);
  }
  if (option.secret === true) {
    notes.push("secret");
  }

  return notes.length > 0
    ? `${option.description} (${notes.join(", ")})`
    : option.description;
}

function formatValue(value: JsonValue): string {
  return JSON.stringify(value) ?? String(value);
}
