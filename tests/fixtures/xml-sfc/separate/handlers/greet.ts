import { greeting } from "../../support/greeting.ts";

export function run(ctx: any): number {
  const name = String(ctx.namedArgs.name ?? "");
  ctx.log("info", `${greeting} ${name}`);

  return typeof ctx.options.code === "number" ? ctx.options.code : 0;
}
