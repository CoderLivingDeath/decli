import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonValue } from "../../../src";
import type { RunContext } from "../../../src/runtime/types";
import { loadTasks, logInfo } from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const tasks = await loadTasks(ctx);
  const scratch = ctx.storages.scratch;
  const exportFile = ctx.storages.exportFile;

  if (scratch?.type !== "temp") {
    throw new Error("scratch storage is not configured");
  }
  if (exportFile?.type !== "custom") {
    throw new Error("exportFile storage is not configured");
  }

  await scratch.ensure();
  const staged = join(scratch.path, "tasks-export.json");

  await writeFile(staged, `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
  const value = JSON.parse(await readFile(staged, "utf8")) as JsonValue;
  await exportFile.write(value);

  logInfo(ctx, `exported ${tasks.length} tasks to ${exportFile.path}`);
  process.stdout.write(`exported ${tasks.length} tasks to ${exportFile.path}\n`);
}
