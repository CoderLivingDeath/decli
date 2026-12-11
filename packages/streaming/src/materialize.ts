import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliConfig, CommandSpec } from "@decli/schema";
import { AssemblyError } from "./lifecycle";
import type { CommandRegistry } from "./registry";
import { RevisionError, type Revision, type RevisionStore } from "./revisions";

/** Проверенная ревизия, scripts и конфиг которой лежат во временном каталоге. */
export interface MaterializedRevision {
  readonly revision: Revision;
  readonly dir: string;
  readonly configPath: string;
  cleanup(): Promise<void>;
}

export interface MaterializeOptions {
  /** Корневой каталог для уникального каталога запуска; по умолчанию os.tmpdir()/decli. */
  readonly dir?: string;
  /** Имя CLI в материализованном конфиге; по умолчанию имя команды. */
  readonly name?: string;
}

export function defaultMaterializeDir(): string {
  return join(tmpdir(), "decli");
}

/**
 * Проверяет закоммиченную ревизию и пишет её sealed scripts и конфиг
 * в уникальный временный каталог. Проверка идёт до создания каталога:
 * при отказе digest, подписи или незакоммиченной команды на диске ничего нет.
 */
export async function materializeRevision(
  registry: CommandRegistry,
  revisions: RevisionStore,
  commandId: string,
  reference = "latest",
  options: MaterializeOptions = {},
): Promise<MaterializedRevision> {
  const revision = resolveCommitted(registry, revisions, commandId, reference);
  await revisions.verify(revision);

  if (revision.spec.commands !== undefined) {
    throw new AssemblyError(
      "command_unbound",
      `group command "${commandId}" has no handler to execute`,
      { commandId },
    );
  }

  if (revision.handler === undefined) {
    throw new AssemblyError(
      "command_unbound",
      `command "${commandId}" has no bound handler`,
      { commandId },
    );
  }

  const root = options.dir ?? defaultMaterializeDir();
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, "decli-run-"));

  try {
    const files = new Map<string, string>();
    revision.scripts.forEach((script, index) => {
      files.set(script.scriptId, `script-${index}.${script.language}`);
    });

    const ref = (scriptId: string, exportName: string): string => {
      const file = files.get(scriptId);

      if (file === undefined) {
        throw new AssemblyError(
          "unknown_target",
          `binding references unknown script "${scriptId}"`,
          { commandId },
        );
      }

      return `./${file}#${exportName}`;
    };

    for (const script of revision.scripts) {
      await writeFile(join(dir, files.get(script.scriptId)!), script.source, "utf8");
    }

    const spec: CommandSpec = {
      ...cloneSpec(revision.spec),
      handler: ref(revision.handler.scriptId, revision.handler.exportName),
      ...(revision.validate === undefined
        ? {}
        : { validate: ref(revision.validate.scriptId, revision.validate.exportName) }),
    };
    const config: CliConfig = {
      specVersion: 1,
      name: options.name ?? commandId,
      commands: { [commandId]: spec },
    };

    await writeFile(join(dir, "decli.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");

    return {
      revision,
      dir,
      configPath: join(dir, "decli.json"),
      cleanup: async () => {
        await rm(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

function resolveCommitted(
  registry: CommandRegistry,
  revisions: RevisionStore,
  commandId: string,
  reference: string,
): Revision {
  const registered = registry.resolve(commandId);
  const target = reference === "latest" ? registered?.revision : reference;

  if (
    registered === undefined ||
    target === undefined ||
    !registry.revisions(commandId).some((entry) => entry.revision === target)
  ) {
    throw new RevisionError(
      "revision_unknown",
      `revision "${reference}" is not committed for command "${commandId}"`,
      { commandId },
    );
  }

  const revision = revisions.resolve(commandId, target);

  if (revision === undefined) {
    throw new RevisionError(
      "revision_unknown",
      `revision "${target}" is not committed for command "${commandId}"`,
      { commandId },
    );
  }

  return revision;
}

function cloneSpec(spec: CommandSpec): CommandSpec {
  return JSON.parse(JSON.stringify(spec)) as CommandSpec;
}
