import type { RunContext } from "decli";

export function run(ctx: RunContext): number {
  return ctx.namedArgs.value === -5 ? 0 : 9;
}
