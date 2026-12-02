import type { RunContext } from "../../../../src/runtime/types";

export function migrate(ctx: RunContext): number {
  if (ctx.command !== "db migrate") {
    return 9;
  }

  return ctx.options.to === "2" ? 0 : 8;
}

export function seed(ctx: RunContext): number {
  return ctx.command === "db seed" ? 0 : 9;
}

export function ping(ctx: RunContext): number {
  return ctx.command === "ping" ? 0 : 9;
}
