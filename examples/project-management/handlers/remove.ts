import type { RunContext } from "../../../src/runtime/types";
import { loadProjects, logInfo, requireProject, saveProjects } from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const projects = await loadProjects(ctx);
  const project = requireProject(projects, Number(ctx.namedArgs.id));

  projects.splice(projects.indexOf(project), 1);
  await saveProjects(ctx, projects);

  logInfo(ctx, `removed project #${project.id}`);
  process.stdout.write(`removed #${project.id}: ${project.name}\n`);
}
