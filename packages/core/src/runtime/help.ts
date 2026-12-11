import type {
  ArgSpec,
  CliConfig,
  CommandSpec,
  JsonValue,
  OptionSpec,
} from "@decli/schema";
import type { BoundCommand } from "./bind";
import { t, type Locale } from "./i18n";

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

export function renderTopLevel(config: CliConfig, locale: Locale = "en"): string {
  const lines: string[] = [];

  lines.push(`${config.name}${config.version ? ` ${config.version}` : ""}`);

  if (config.description !== undefined) {
    lines.push("", config.description);
  }

  lines.push("", `${t(locale, "usageLabel")}: ${topUsage(config)}`);
  lines.push(...renderCommandList(config.commands, locale));
  lines.push(...renderGlobalOptions(locale));

  return lines.join("\n");
}

export function renderGroup(
  config: CliConfig,
  path: readonly string[],
  group: CommandSpec,
  locale: Locale = "en",
): string {
  const lines: string[] = [
    `${t(locale, "usageLabel")}: ${usageFor(config, path, group)}`,
    "",
    group.description,
  ];

  if (group.deprecated !== undefined) {
    lines.push("", `${t(locale, "deprecatedLabel")}: ${group.deprecated}`);
  }

  if (group.aliases !== undefined && group.aliases.length > 0) {
    lines.push("", `${t(locale, "aliasesLabel")}: ${group.aliases.join(", ")}`);
  }

  lines.push(...renderCommandList(group.commands ?? {}, locale));
  lines.push(...renderGlobalOptions(locale));

  return lines.join("\n");
}

export function renderCommand(
  config: CliConfig,
  path: readonly string[],
  command: CommandSpec,
  locale: Locale = "en",
): string {
  const lines: string[] = [
    `${t(locale, "usageLabel")}: ${usageLine(config, path, command)}`,
    "",
    command.description,
  ];

  if (command.deprecated !== undefined) {
    lines.push("", `${t(locale, "deprecatedLabel")}: ${command.deprecated}`);
  }

  if (command.aliases !== undefined && command.aliases.length > 0) {
    lines.push("", `${t(locale, "aliasesLabel")}: ${command.aliases.join(", ")}`);
  }

  const args = command.args ?? [];

  if (args.length > 0) {
    const width = Math.max(...args.map((arg) => arg.name.length));
    lines.push("", `${t(locale, "argumentsLabel")}:`);

    for (const arg of args) {
      lines.push(`  ${arg.name.padEnd(width)}  ${describeArg(arg, locale)}`);
    }
  }

  const options = command.options ?? [];
  const rows: Array<[string, string]> = options.map((option) => [
    optionFlags(option),
    describeOption(option, locale),
  ]);

  rows.push(["-h, --help", t(locale, "showHelp")]);

  const width = Math.max(...rows.map(([flags]) => flags.length));
  lines.push("", `${t(locale, "optionsLabel")}:`);

  for (const [flags, description] of rows) {
    lines.push(`  ${flags.padEnd(width)}  ${description}`);
  }

  if (command.examples !== undefined && command.examples.length > 0) {
    lines.push("", `${t(locale, "examplesLabel")}:`);

    for (const example of command.examples) {
      lines.push(`  ${example}`);
    }
  }

  return lines.join("\n");
}

export function runnerHelp(version: string, locale: Locale = "en"): string {
  return [
    `decli ${version}`,
    t(locale, "runnerTagline"),
    "",
    `${t(locale, "usageLabel")}:`,
    "  decli <config> <command> [args...] [options...]",
    "  decli build --config <config> [options]",
    "  decli workflow run|resume <workflow-file>",
    "  decli --help | --version",
    "",
    t(locale, "configFormats"),
    "",
    `${t(locale, "optionsLabel")}:`,
    `  -h, --help       ${t(locale, "showThisHelp")}`,
    `  -V, --version    ${t(locale, "showVersion")}`,
    `  -w, --watch      ${t(locale, "watchOutput")}`,
  ].join("\n");
}

/** Печатает разрешённую команду и значения без вызова handler. */
export function renderDryRun(
  config: CliConfig,
  path: readonly string[],
  command: CommandSpec,
  bound: BoundCommand,
  locale: Locale = "en",
): string {
  const lines: string[] = [
    `${t(locale, "commandLabel")}: ${[config.name, ...path].join(" ")}`,
  ];

  const args = (command.args ?? []).filter((arg) =>
    Object.hasOwn(bound.namedArgs, arg.name),
  );

  if (args.length > 0) {
    lines.push("", `${t(locale, "argumentsLabel")}:`);

    for (const arg of args) {
      lines.push(`  ${arg.name}: ${JSON.stringify(bound.namedArgs[arg.name])}`);
    }
  }

  const options = (command.options ?? []).filter(
    (option) => bound.options[option.name] !== undefined,
  );

  if (options.length > 0) {
    lines.push("", `${t(locale, "optionsLabel")}:`);

    for (const option of options) {
      lines.push(`  ${option.name}: ${JSON.stringify(bound.options[option.name])}`);
    }
  }

  return lines.join("\n");
}

function renderCommandList(
  commands: Record<string, CommandSpec>,
  locale: Locale,
): string[] {
  const visible = Object.entries(commands).filter(
    ([, command]) => command.hidden !== true,
  );

  if (visible.length === 0) {
    return [];
  }

  const width = Math.max(...visible.map(([name]) => name.length));
  const lines = ["", `${t(locale, "commandsLabel")}:`];

  for (const [name, command] of visible) {
    lines.push(`  ${name.padEnd(width)}  ${command.description}`);
  }

  return lines;
}

function renderGlobalOptions(locale: Locale): string[] {
  return [
    "",
    `${t(locale, "optionsLabel")}:`,
    `  -h, --help       ${t(locale, "showHelp")}`,
    `  -V, --version    ${t(locale, "showVersion")}`,
    `  -v, --verbose    ${t(locale, "verboseOutput")}`,
    `  -q, --quiet      ${t(locale, "quietOutput")}`,
    `  --dry-run        ${t(locale, "dryRunOutput")}`,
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

function describeArg(arg: ArgSpec, locale: Locale): string {
  const notes: string[] = [arg.type];

  if (arg.required === true) {
    notes.push(t(locale, "noteRequired"));
  }
  if (arg.variadic === true) {
    notes.push(t(locale, "noteVariadic"));
  }
  if (arg.default !== undefined) {
    notes.push(t(locale, "noteDefault", formatValue(arg.default)));
  }
  if (arg.choices !== undefined) {
    notes.push(
      t(locale, "noteOneOf", arg.choices.map(formatValue).join(" | ")),
    );
  }
  if (arg.secret === true) {
    notes.push(t(locale, "noteSecret"));
  }

  return `${arg.description} (${notes.join(", ")})`;
}

function describeOption(option: OptionSpec, locale: Locale): string {
  const notes: string[] = [];

  if (option.required === true) {
    notes.push(t(locale, "noteRequired"));
  }
  if (option.default !== undefined) {
    notes.push(t(locale, "noteDefault", formatValue(option.default)));
  }
  if (option.choices !== undefined) {
    notes.push(
      t(locale, "noteOneOf", option.choices.map(formatValue).join(" | ")),
    );
  }
  if (option.repeatable === true) {
    notes.push(t(locale, "noteRepeatable"));
  }
  if (option.env !== undefined) {
    notes.push(t(locale, "noteEnv", option.env));
  }
  if (option.secret === true) {
    notes.push(t(locale, "noteSecret"));
  }

  return notes.length > 0
    ? `${option.description} (${notes.join(", ")})`
    : option.description;
}

function formatValue(value: JsonValue): string {
  return JSON.stringify(value) ?? String(value);
}