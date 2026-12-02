import type { Context, LogLevel } from "../../../../src/runtime/types";

export function report(): { message: string; exitCode: number } {
  return { message: "custom failure", exitCode: 7 };
}

export function write(ctx: Context & { level: LogLevel }): false | undefined {
  return ctx.level === "info" ? false : undefined;
}
