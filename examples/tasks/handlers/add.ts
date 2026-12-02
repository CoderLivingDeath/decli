import type { RunContext } from "../../../src/runtime/types";
import { loadTasks, logInfo, nextId, saveTasks } from "./common";

export async function validate(ctx: RunContext): Promise<string | undefined> {
  const title = String(ctx.namedArgs.title).trim().toLowerCase();
  const tasks = await loadTasks(ctx);

  return tasks.some((task) => task.title.toLowerCase() === title)
    ? "a task with this title already exists"
    : undefined;
}

export async function run(ctx: RunContext): Promise<void> {
  const tasks = await loadTasks(ctx);

  const title = String(ctx.namedArgs.title).trim();
  const tags = Array.isArray(ctx.namedArgs.tags)
    ? ctx.namedArgs.tags.map(String)
    : [];
  const priority = typeof ctx.options.priority === "number" ? ctx.options.priority : 2;
  const id = nextId(tasks);

  tasks.push({
    id,
    title,
    tags,
    priority,
    done: false,
    createdAt: new Date().toISOString(),
  });
  await saveTasks(ctx, tasks);

  logInfo(ctx, `added task #${id}`);
  process.stdout.write(`added #${id}: ${title}\n`);
}
