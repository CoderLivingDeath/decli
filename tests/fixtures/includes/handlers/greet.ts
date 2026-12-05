import type { RunContext } from "decli";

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
