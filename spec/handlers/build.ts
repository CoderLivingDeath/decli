import type { RunContext } from "../../src/runtime/types";

export function run(ctx: RunContext): void {
  const manifest = String(ctx.namedArgs.manifest ?? "./manifest.json");
  const out = String(ctx.options.out ?? "");
  const defines = Array.isArray(ctx.options.define)
    ? ctx.options.define.map(String)
    : [];
  const config = ctx.options.config;

  ctx.log(
    "info",
    `build ${manifest} -> ${out} (${defines.length} defines, config: ${config === undefined ? "none" : "inline"})`,
  );
}
