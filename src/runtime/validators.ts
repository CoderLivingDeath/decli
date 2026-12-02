import type { CommandSpec, JsonValue } from "../config/schema";
import type { BoundCommand } from "./bind";
import { UsageError } from "./errors";
import type { HandlerRegistry } from "./handlers";
import type { CommandValidator, Context, RunContext, Validator } from "./types";

export interface ValueValidationOptions {
  command: CommandSpec;
  bound: BoundCommand;
  context: Context;
  registry: HandlerRegistry;
  usage: string;
}

function asUsageError(error: unknown, usage: string): UsageError {
  if (error instanceof UsageError) {
    return error;
  }

  const message = error instanceof Error ? error.message : String(error);
  return new UsageError(message, usage);
}

async function runValueValidator(
  registry: HandlerRegistry,
  target: string | ((...args: never[]) => unknown),
  value: JsonValue,
  context: Context,
  usage: string,
): Promise<void> {
  const validator = (await registry.resolve(target)) as unknown as Validator;

  try {
    const outcome = await validator(value, context);

    if (typeof outcome === "string" && outcome.length > 0) {
      throw new UsageError(outcome, usage);
    }
  } catch (error) {
    throw asUsageError(error, usage);
  }
}

/**
 * Вызывает `validate` аргументов, затем опций — в порядке объявления.
 * Отсутствующие необязательные значения пропускаются.
 */
export async function runValueValidators(
  options: ValueValidationOptions,
): Promise<void> {
  for (const arg of options.command.args ?? []) {
    if (arg.validate === undefined) {
      continue;
    }

    const value = options.bound.namedArgs[arg.name];

    if (value === undefined) {
      continue;
    }

    await runValueValidator(
      options.registry,
      arg.validate,
      value,
      options.context,
      options.usage,
    );
  }

  for (const option of options.command.options ?? []) {
    if (option.validate === undefined) {
      continue;
    }

    const value = options.bound.options[option.name];

    if (value === undefined) {
      continue;
    }

    await runValueValidator(
      options.registry,
      option.validate,
      value,
      options.context,
      options.usage,
    );
  }
}

export async function runCommandValidator(
  registry: HandlerRegistry,
  target: string | ((...args: never[]) => unknown),
  context: RunContext,
  usage: string,
): Promise<void> {
  const validator = (await registry.resolve(target)) as unknown as CommandValidator;

  try {
    const outcome = await validator(context);

    if (typeof outcome === "string" && outcome.length > 0) {
      throw new UsageError(outcome, usage);
    }
  } catch (error) {
    throw asUsageError(error, usage);
  }
}
