import type { RunContext } from "../../../src/runtime/types";
import { loadTasks, logInfo, requireTask, saveTasks } from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const id = Number(ctx.namedArgs.id);
  const tasks = await loadTasks(ctx);
  const task = requireTask(tasks, id);

  task.done = true;
  await saveTasks(ctx, tasks);

  logInfo(ctx, `completed task #${id}`);
  process.stdout.write(`done #${id}: ${task.title}\n`);
}
