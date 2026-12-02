import type { Context } from "../../src/runtime/types";

export function report(
  ctx: Context & { error: Error; exitCode: number },
): { message: string; exitCode: number } {
  return { message: ctx.error.message, exitCode: ctx.exitCode };
}
