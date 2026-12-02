import type { RunContext } from "../../../../src/runtime/types";

export function run(ctx: RunContext): void {
  ctx.log("info", "from handler");
}
