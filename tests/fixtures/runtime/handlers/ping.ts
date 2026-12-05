import type { RunContext } from "decli";

export function run(ctx: RunContext): void {
  ctx.log("info", "from handler");
}
