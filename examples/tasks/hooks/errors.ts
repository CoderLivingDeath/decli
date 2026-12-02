import type { Context } from "../../../src/runtime/types";

export function report(
  ctx: Context & { error: Error; exitCode: number },
): { message: string; exitCode: number } {
  const hint = ctx.error.message.includes("not found")
    ? ' — run "tasks list --all" to see ids'
    : "";

  return { message: `${ctx.error.message}${hint}`, exitCode: ctx.exitCode };
}
