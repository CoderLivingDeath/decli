import type { RunContext } from "../../../../src/runtime/types";

export function run(ctx: RunContext): number {
  return ctx.namedArgs.value === -5 ? 0 : 9;
}
