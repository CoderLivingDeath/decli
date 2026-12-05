import type { RunContext } from "decli";

export function run(ctx: RunContext): number {
  return typeof ctx.options.token === "string" && ctx.options.token.length > 0 ? 0 : 3;
}
