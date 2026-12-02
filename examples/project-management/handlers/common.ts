import type { ConfigStorageHandle, JsonValue } from "../../../src";
import type { RunContext } from "../../../src/runtime/types";

export const STATUSES = ["planned", "active", "done", "archived"] as const;
export type ProjectStatus = (typeof STATUSES)[number];

export interface Project {
  id: number;
  name: string;
  description: string;
  owner: string;
  priority: number;
  status: ProjectStatus;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export function projectsStorage(ctx: RunContext): ConfigStorageHandle {
  const storage = ctx.storages.projects;

  if (storage?.type !== "config") {
    throw new Error("projects storage is not configured");
  }

  return storage;
}

export async function loadProjects(ctx: RunContext): Promise<Project[]> {
  const value = await projectsStorage(ctx).read();
  return Array.isArray(value) ? (value as unknown as Project[]) : [];
}

export async function saveProjects(
  ctx: RunContext,
  projects: readonly Project[],
): Promise<void> {
  await projectsStorage(ctx).write(projects as unknown as JsonValue);
}

export function logInfo(ctx: RunContext, message: string): void {
  const storage = ctx.storages.logs;

  if (storage?.type === "log") {
    storage.write("info", message);
  }
}

export function nextId(projects: readonly Project[]): number {
  return projects.reduce((max, project) => Math.max(max, project.id), 0) + 1;
}

export function requireProject(projects: Project[], id: number): Project {
  const project = projects.find((item) => item.id === id);

  if (project === undefined) {
    throw new Error(`project #${id} not found`);
  }

  return project;
}
