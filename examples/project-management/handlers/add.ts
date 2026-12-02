import type { RunContext } from "../../../src/runtime/types";
import {
  loadProjects,
  logInfo,
  nextId,
  saveProjects,
  type Project,
  type ProjectStatus,
} from "./common";

export async function validate(ctx: RunContext): Promise<string | undefined> {
  const name = String(ctx.namedArgs.name).trim().toLowerCase();
  const projects = await loadProjects(ctx);

  return projects.some((project) => project.name.toLowerCase() === name)
    ? "a project with this name already exists"
    : undefined;
}

export async function run(ctx: RunContext): Promise<void> {
  const projects = await loadProjects(ctx);
  const now = new Date().toISOString();

  const status =
    typeof ctx.options.status === "string"
      ? (ctx.options.status as ProjectStatus)
      : "planned";

  const project: Project = {
    id: nextId(projects),
    name: String(ctx.namedArgs.name).trim(),
    description:
      typeof ctx.options.description === "string" ? ctx.options.description : "",
    owner: typeof ctx.options.owner === "string" ? ctx.options.owner : "unassigned",
    priority: typeof ctx.options.priority === "number" ? ctx.options.priority : 2,
    status,
    tags: Array.isArray(ctx.namedArgs.tags) ? ctx.namedArgs.tags.map(String) : [],
    createdAt: now,
    updatedAt: now,
  };

  projects.push(project);
  await saveProjects(ctx, projects);

  logInfo(ctx, `created project #${project.id}`);
  process.stdout.write(`created #${project.id}: ${project.name} [${project.status}]\n`);
}
