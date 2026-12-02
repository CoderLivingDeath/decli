import type { RunContext } from "../../../src/runtime/types";

export function run(ctx: RunContext): void {
  const name = String(ctx.namedArgs.name ?? "");
  const text = `Hello, ${name}!`;
  const output = ctx.options.shout === true ? text.toUpperCase() : text;
  process.stdout.write(`${output}\n`);
}
