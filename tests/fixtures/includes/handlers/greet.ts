import type { RunContext } from "../../../../src/runtime/types";

export function run(ctx: RunContext): number {
  const words = Array.isArray(ctx.namedArgs.words)
    ? ctx.namedArgs.words.map(String)
    : [];

  const valid =
    ctx.namedArgs.name === "World" &&
    words.join(" ") === "and friends" &&
    ctx.options.shout === false;

  return valid ? 0 : 9;
}
