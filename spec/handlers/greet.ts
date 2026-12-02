import type { RunContext } from "../../src/runtime/types";

export function validate(ctx: RunContext): string | undefined {
  const name = ctx.namedArgs.name;

  return typeof name === "string" && name.trim() !== ""
    ? undefined
    : "name must not be empty";
}

export function run(ctx: RunContext): void {
  const name = String(ctx.namedArgs.name ?? "");
  const words = Array.isArray(ctx.namedArgs.words)
    ? ctx.namedArgs.words.map(String)
    : [];
  const text = [ctx.variables.greeting, name, ...words].join(" ");
  const output = ctx.options.shout === true ? text.toUpperCase() : text;
  const times = typeof ctx.options.times === "number" ? ctx.options.times : 1;

  for (let index = 0; index < times; index += 1) {
    process.stdout.write(`${output}\n`);
  }
}
