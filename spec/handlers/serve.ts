import type { RunContext } from "../../src/runtime/types";

export function run(ctx: RunContext): void {
  const port = typeof ctx.options.port === "number" ? ctx.options.port : 8080;
  const rate = typeof ctx.options.rate === "number" ? ctx.options.rate : 0.5;
  const host = String(ctx.options.host ?? "127.0.0.1");

  ctx.log("info", `listen http://${host}:${port} (rate ${rate}x)`);
}
