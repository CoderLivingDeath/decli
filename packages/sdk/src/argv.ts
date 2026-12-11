import type { CommandDescriptor } from "./descriptor";
import { optionFlag } from "./descriptor";

export type FormScalar = string | boolean | number;
export type FormFieldValue = FormScalar | FormScalar[];

/** Значения формы: аргументы и опции по именам из дескриптора. */
export interface FormValues {
  args?: Record<string, FormFieldValue | undefined>;
  options?: Record<string, FormFieldValue | undefined>;
}

/**
 * Переводит значения формы в argv без приведения типов и валидации:
 * это делает рантайм CLI, поэтому форма и терминал получают один вход.
 */
export function buildArgv(command: CommandDescriptor, values: FormValues): string[] {
  if (!command.runnable) {
    throw new Error(
      `command "${command.name}" cannot be represented as a form: ${command.reason ?? "unsupported"}`,
    );
  }

  const argv: string[] = [];

  for (const arg of command.args) {
    const value = values.args?.[arg.name];
    const list = Array.isArray(value) ? value : value === undefined ? [] : [value];

    for (const item of list) {
      // shortcut: пустая строка считается незаполненным полем, иначе required не дойдёт до рантайма.
      if (item === "") {
        continue;
      }
      argv.push(String(item));
    }
  }

  for (const option of command.options) {
    const value = values.options?.[option.name];

    if (option.type === "boolean") {
      const enabled = asBoolean(value);

      if (enabled === true) {
        argv.push(optionFlag(option));
      } else if (enabled === false && option.long !== undefined) {
        argv.push(`--no-${option.long}`);
      }
      continue;
    }

    const list = Array.isArray(value) ? value : value === undefined ? [] : [value];

    for (const item of list) {
      if (item === "") {
        continue;
      }
      argv.push(optionFlag(option), String(item));
    }
  }

  return argv;
}

function asBoolean(value: FormFieldValue | undefined): boolean | undefined {
  if (value === true || value === "true" || value === "1") {
    return true;
  }
  if (value === false || value === "false" || value === "0") {
    return false;
  }
  return undefined;
}