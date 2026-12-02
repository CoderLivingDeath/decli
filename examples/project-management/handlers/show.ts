import type { RunContext } from "../../../src/runtime/types";
import { loadProjects, requireProject } from "./common";

export async function run(ctx: RunContext): Promise<void> {
  const project = requireProject(await loadProjects(ctx), Number(ctx.namedArgs.id));

  const lines = [
    `#${project.id} ${project.name}`,
    `  status:      ${project.status}`,
    `  priority:    ${project.priority}`,
    `  owner:       ${project.owner}`,
    `  tags:        ${project.tags.length > 0 ? project.tags.join(", ") : "-"}`,
    `  description: ${project.description === "" ? "-" : project.description}`,
    `  created:     ${project.createdAt}`,
    `  updated:     ${project.updatedAt}`,
  ];

  process.stdout.write(`${lines.join("\n")}\n`);
}
