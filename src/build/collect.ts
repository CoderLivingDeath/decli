import type { CliConfig, CommandSpec } from "../config/schema";

export function collectHandlerRefs(config: CliConfig): string[] {
  const refs = new Set<string>();

  for (const command of Object.values(config.commands)) {
    visitCommand(command, refs);
  }

  for (const hook of config.hooks ?? []) {
    addTarget(refs, hook.handler);
  }

  for (const storage of Object.values(config.storages ?? {})) {
    addTarget(refs, storage.validate);
  }

  return [...refs];
}

function visitCommand(command: CommandSpec, refs: Set<string>): void {
  addTarget(refs, command.handler);
  addTarget(refs, command.validate);

  for (const arg of command.args ?? []) {
    addTarget(refs, arg.validate);
  }

  for (const option of command.options ?? []) {
    addTarget(refs, option.validate);
  }

  for (const nested of Object.values(command.commands ?? {})) {
    visitCommand(nested, refs);
  }
}

function addTarget(refs: Set<string>, target: unknown): void {
  if (typeof target === "string") {
    refs.add(target);
  }
}

export async function expandIncludes(
  patterns: readonly string[],
  configDir: string,
): Promise<string[]> {
  const files = new Set<string>();

  for (const pattern of patterns) {
    const glob = new Bun.Glob(pattern);

    for await (const file of glob.scan({ cwd: configDir, absolute: true })) {
      files.add(file);
    }
  }

  return [...files].sort();
}
