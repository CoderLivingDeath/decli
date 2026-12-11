import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import type { CliConfig, CommandSpec, XmlScriptBody } from "@decli/schema";
import { SpecError } from "./errors";
import {
  HandlerRegistry,
  type HandlerResolver,
  type HandlerTarget,
} from "./handlers";
import type { Handler } from "./types";

const SCRIPT_REF = /^script:([a-z][a-z0-9-]*)#([A-Za-z_$][A-Za-z0-9_$]*)$/;

/** Один импорт на исходник и каталог: повторный запуск не пересобирает модуль. */
const modulesBySource = new Map<string, Promise<Record<string, unknown>>>();

/**
 * Реестр обработчиков XML SFC: `script:<id>#<export>` ищется в
 * запечатанных модулях, остальные ссылки — обычные файлы рядом с XML.
 */
class XmlHandlerRegistry implements HandlerResolver {
  constructor(
    private readonly modules: ReadonlyMap<string, Record<string, unknown>>,
    private readonly files: HandlerRegistry,
  ) {}

  async resolve(target: HandlerTarget): Promise<Handler> {
    if (typeof target === "string" && target.startsWith("script:")) {
      const match = SCRIPT_REF.exec(target);

      if (match === null) {
        throw new SpecError(`xml_script_error: invalid script reference "${target}"`);
      }

      const id = match[1]!;
      const exportName = match[2]!;
      const module = this.modules.get(id);

      if (module === undefined) {
        throw new SpecError(`xml_script_error: unknown script "${id}"`);
      }

      const candidate = module[exportName];

      if (typeof candidate !== "function") {
        throw new SpecError(
          `xml_script_error: export "${exportName}" not found in script "${id}"`,
        );
      }

      return candidate as Handler;
    }

    return this.files.resolve(target);
  }
}

/** Компилирует и импортирует все `<script>` до разрешения ссылок. */
export async function createXmlHandlerRegistry(
  configPath: string,
  config: CliConfig,
  scripts: readonly XmlScriptBody[],
): Promise<HandlerResolver> {
  const modules = new Map<string, Record<string, unknown>>();

  for (const script of scripts) {
    modules.set(script.id, await importScript(configPath, script));
  }

  const registry = new XmlHandlerRegistry(modules, new HandlerRegistry(dirname(configPath)));

  for (const ref of collectScriptRefs(config)) {
    await registry.resolve(ref);
  }

  return registry;
}

async function importScript(
  configPath: string,
  script: XmlScriptBody,
): Promise<Record<string, unknown>> {
  const key = `${dirname(configPath)}\0${script.lang}\0${script.body}`;
  let pending = modulesBySource.get(key);

  if (pending === undefined) {
    pending = buildAndImport(configPath, script);
    modulesBySource.set(key, pending);
  }

  try {
    return await pending;
  } catch (error) {
    modulesBySource.delete(key);
    throw error;
  }
}

async function buildAndImport(
  configPath: string,
  script: XmlScriptBody,
): Promise<Record<string, unknown>> {
  const virtualPath = resolve(
    dirname(configPath),
    `.decli-sfc-${script.id}-${randomUUID()}.${script.lang}`,
  );

  const buildOptions = {
    entrypoints: [virtualPath],
    files: { [virtualPath]: script.body },
    write: false,
    target: "bun" as const,
    format: "esm" as const,
    throw: false,
  };

  const result = await Bun.build(buildOptions);

  if (!result.success) {
    const details = result.logs
      .map((log) => `${log.level}: ${log.message}`)
      .join("\n");
    throw new SpecError(
      `xml_script_error: cannot compile script "${script.id}"` +
        (details.length === 0 ? "" : `:\n${details}`),
    );
  }

  const output = result.outputs[0];

  if (output === undefined) {
    throw new SpecError(`xml_script_error: script "${script.id}" produced no output`);
  }

  const code = await output.text();
  const url = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;

  try {
    return (await import(url)) as Record<string, unknown>;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SpecError(`xml_script_error: cannot load script "${script.id}": ${reason}`);
  }
}

function collectScriptRefs(config: CliConfig): string[] {
  const refs = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string" && value.startsWith("script:")) {
      refs.add(value);
    }
  };

  for (const command of Object.values(config.commands)) {
    visitCommand(command, add);
  }

  for (const hook of config.hooks ?? []) {
    add(hook.handler);
  }

  for (const storage of Object.values(config.storages ?? {})) {
    add(storage.validate);
  }

  return [...refs];
}

function visitCommand(command: CommandSpec, add: (value: unknown) => void): void {
  add(command.handler);
  add(command.validate);

  for (const arg of command.args ?? []) {
    add(arg.validate);
  }

  for (const option of command.options ?? []) {
    add(option.validate);
  }

  for (const nested of Object.values(command.commands ?? {})) {
    visitCommand(nested, add);
  }
}
