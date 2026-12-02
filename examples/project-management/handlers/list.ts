import type { RunContext } from "../../../src/runtime/types";
import { loadProjects } from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const includeAll = ctx.options.all === true;
  const status =
    typeof ctx.options.status === "string" ? ctx.options.status : undefined;
  const tag = typeof ctx.options.tag === "string" ? ctx.options.tag : undefined;

  const projects = (await loadProjects(ctx))
    .filter(
      (project) =>
        includeAll || (project.status !== "done" && project.status !== "archived"),
    )
    .filter((project) => status === undefined || project.status === status)
    .filter((project) => tag === undefined || project.tags.includes(tag));

  if (projects.length === 0) {
    ctx.log("info", "no projects");
    return;
  }

  const idWidth = Math.max(...projects.map((project) => `#${project.id}`.length));
  const statusWidth = Math.max(...projects.map((project) => project.status.length));

  for (const project of projects) {
    const id = `#${project.id}`.padEnd(idWidth);
    const tags = project.tags.length > 0 ? ` [${project.tags.join(", ")}]` : "";
    process.stdout.write(
      `  ${id}  p${project.priority}  ${project.status.padEnd(statusWidth)}  ${project.name}${tags}\n`,
    );
  }
}
