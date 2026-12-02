import type { RunContext } from "../../../src/runtime/types";
import { loadTasks } from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const includeDone = ctx.options.all === true;
  const tag = typeof ctx.options.tag === "string" ? ctx.options.tag : undefined;

  const tasks = (await loadTasks(ctx))
    .filter((task) => includeDone || !task.done)
    .filter((task) => tag === undefined || task.tags.includes(tag));

  if (tasks.length === 0) {
    ctx.log("info", "no tasks");
    return;
  }

  for (const task of tasks) {
    const mark = task.done ? "x" : " ";
    const tags = task.tags.length > 0 ? ` [${task.tags.join(", ")}]` : "";
    process.stdout.write(`${mark} #${task.id} p${task.priority} ${task.title}${tags}\n`);
  }
}
