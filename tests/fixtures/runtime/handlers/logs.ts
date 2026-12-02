import type { RunContext } from "../../../../src/runtime/types";

export function run(ctx: RunContext): void {
  ctx.log("debug", "debug line");
  ctx.log("info", "info line");
  ctx.log("warn", "warn line");
}
