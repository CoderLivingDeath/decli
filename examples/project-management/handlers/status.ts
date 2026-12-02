import type { RunContext } from "../../../src/runtime/types";
import {
  loadProjects,
  logInfo,
  requireProject,
  saveProjects,
  type ProjectStatus,
} from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const projects = await loadProjects(ctx);
  const project = requireProject(projects, Number(ctx.namedArgs.id));
  const next = String(ctx.namedArgs.value) as ProjectStatus;
  const previous = project.status;

  project.status = next;
  project.updatedAt = new Date().toISOString();
  await saveProjects(ctx, projects);

  logInfo(ctx, `project #${project.id}: ${previous} -> ${next}`);
  process.stdout.write(`#${project.id} ${project.name}: ${previous} -> ${next}\n`);
}
