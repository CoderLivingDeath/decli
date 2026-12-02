import type { ConfigStorageHandle, JsonValue } from "../../../src";
import type { RunContext } from "../../../src/runtime/types";

export interface Task {
  id: number;
  title: string;
  tags: string[];
  priority: number;
  done: boolean;
  createdAt: string;
}

export function tasksStorage(ctx: RunContext): ConfigStorageHandle {
  const storage = ctx.storages.tasks;

  if (storage?.type !== "config") {
    throw new Error("tasks storage is not configured");
  }

  return storage;
}

export async function loadTasks(ctx: RunContext): Promise<Task[]> {
  const value = await tasksStorage(ctx).read();
  return Array.isArray(value) ? (value as unknown as Task[]) : [];
}

export async function saveTasks(
  ctx: RunContext,
  tasks: readonly Task[],
): Promise<void> {
  await tasksStorage(ctx).write(tasks as unknown as JsonValue);
}

export function logInfo(ctx: RunContext, message: string): void {
  const storage = ctx.storages.logs;

  if (storage?.type === "log") {
    storage.write("info", message);
  }
}

export function nextId(tasks: readonly Task[]): number {
  return tasks.reduce((max, task) => Math.max(max, task.id), 0) + 1;
}

export function requireTask(tasks: Task[], id: number): Task {
  const task = tasks.find((item) => item.id === id);

  if (task === undefined) {
    throw new Error(`task #${id} not found`);
  }

  return task;
}
