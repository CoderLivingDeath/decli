import { VALUE_TYPES, type ArgSpec, type CliConfig, type CommandSpec, type JsonValue, type OptionSpec, type ValueType } from "@decli/schema";

/** Поле формы: аргумент или опция команды. */
export interface FieldDescriptorBase {
  name: string;
  type: ValueType;
  description: string;
  required: boolean;
  secret: boolean;
  default?: JsonValue;
  choices?: JsonValue[];
}

export interface ArgumentDescriptor extends FieldDescriptorBase {
  kind: "argument";
  variadic: boolean;
}

export interface OptionDescriptor extends FieldDescriptorBase {
  kind: "option";
  repeatable: boolean;
  short?: string;
  long?: string;
  env?: string;
}

export type FieldDescriptor = ArgumentDescriptor | OptionDescriptor;

export interface CommandDescriptor {
  /** Канонический путь команды, например `"deploy status"`. */
  name: string;
  path: string[];
  aliases: string[];
  description: string;
  args: ArgumentDescriptor[];
  options: OptionDescriptor[];
  hidden: boolean;
  deprecated?: string;
  runnable: boolean;
  /** Причина, по которой форма не может представить команду. */
  reason?: string;
  /** Команда терминала, которую показывает интерфейс вместо формы. */
  invocation: string;
}

export interface AppDescriptor {
  name: string;
  version?: string;
  description?: string;
  commands: CommandDescriptor[];
}

/** Команды, которые показывает список форм: скрытые не попадают в выдачу. */
export function listCommands(app: AppDescriptor): CommandDescriptor[] {
  return app.commands.filter((command) => !command.hidden);
}

/**
 * Строит JSON-безопасный дескриптор из уже загруженного конфига.
 * Конфиг не перечитывается и не валидируется повторно.
 */
export function describeApp(config: CliConfig): AppDescriptor {
  const commands: CommandDescriptor[] = [];

  collectCommands(config, config.commands, [], false, undefined, commands);

  return {
    name: config.name,
    ...(config.version !== undefined ? { version: config.version } : {}),
    ...(config.description !== undefined ? { description: config.description } : {}),
    commands,
  };
}

function collectCommands(
  config: CliConfig,
  commands: Record<string, CommandSpec>,
  path: string[],
  parentHidden: boolean,
  parentDeprecated: string | undefined,
  out: CommandDescriptor[],
): void {
  for (const [name, command] of Object.entries(commands)) {
    const nextPath = [...path, name];
    const hidden = parentHidden || command.hidden === true;
    const deprecated = command.deprecated ?? parentDeprecated;

    if (command.commands !== undefined) {
      collectCommands(config, command.commands, nextPath, hidden, deprecated, out);
      continue;
    }

    out.push(describeCommand(config, nextPath, command, hidden, deprecated));
  }
}

function describeCommand(
  config: CliConfig,
  path: string[],
  command: CommandSpec,
  hidden: boolean,
  deprecated: string | undefined,
): CommandDescriptor {
  const args = (command.args ?? []).map(describeArgument);
  const options = (command.options ?? []).map(describeOption);
  const reason = unsupportedReason(args, options);

  return {
    name: path.join(" "),
    path,
    aliases: command.aliases !== undefined ? [...command.aliases] : [],
    description: command.description,
    args,
    options,
    hidden,
    ...(deprecated !== undefined ? { deprecated } : {}),
    runnable: reason === undefined,
    ...(reason !== undefined ? { reason } : {}),
    invocation: `decli run ${config.name} ${path.join(" ")}`,
  };
}

function describeArgument(arg: ArgSpec): ArgumentDescriptor {
  return {
    kind: "argument",
    name: arg.name,
    type: arg.type as ValueType,
    description: arg.description,
    required: arg.required === true,
    variadic: arg.variadic === true,
    secret: arg.secret === true,
    ...(arg.default !== undefined ? { default: arg.default } : {}),
    ...(arg.choices !== undefined ? { choices: arg.choices } : {}),
  };
}

function describeOption(option: OptionSpec): OptionDescriptor {
  return {
    kind: "option",
    name: option.name,
    type: option.type as ValueType,
    description: option.description,
    required: option.required === true,
    repeatable: option.repeatable === true,
    secret: option.secret === true,
    ...(option.short !== undefined ? { short: option.short } : {}),
    ...(option.long !== undefined ? { long: option.long } : {}),
    ...(option.env !== undefined ? { env: option.env } : {}),
    ...(option.default !== undefined ? { default: option.default } : {}),
    ...(option.choices !== undefined ? { choices: option.choices } : {}),
  };
}

function unsupportedReason(
  args: ArgumentDescriptor[],
  options: OptionDescriptor[],
): string | undefined {
  for (const field of [...args, ...options]) {
    if (!(VALUE_TYPES as readonly string[]).includes(field.type)) {
      return `unsupported value type "${String(field.type)}" for ${field.kind} "${field.name}"`;
    }
  }

  for (const option of options) {
    // Отрицание булевой опции парсер понимает только для длинного имени.
    if (option.type === "boolean" && option.default === true && option.long === undefined) {
      return `boolean option "${optionFlag(option)}" defaults to true and has no long name to negate`;
    }
  }

  return undefined;
}

export function optionFlag(option: OptionDescriptor): string {
  return option.long !== undefined ? `--${option.long}` : `-${option.short}`;
}
