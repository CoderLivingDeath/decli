import type { Context, LogLevel } from "../../src/runtime/types";

export function write(_ctx: Context & { level: LogLevel }): void {
  // Ничего не подавляем: стандартный вывод в stderr.
}
