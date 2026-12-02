import type { RunContext } from "../../../../src/runtime/types";

export function validate(ctx: RunContext): string | undefined {
  const name = ctx.namedArgs.name;

  if (name === "nobody") {
    return "name must not be nobody";
  }

  return undefined;
}

export async function run(ctx: RunContext): Promise<void> {
  const name = String(ctx.namedArgs.name ?? "");
  const words = Array.isArray(ctx.namedArgs.words)
    ? ctx.namedArgs.words.map(String)
    : [];
  const times = typeof ctx.options.times === "number" ? ctx.options.times : 1;
  const text = [ctx.variables.greeting, name, ...words].join(" ");
  const line = ctx.options.shout === true ? text.toUpperCase() : text;

  for (let index = 0; index < times; index += 1) {
    process.stdout.write(`${line}\n`);
  }
}
