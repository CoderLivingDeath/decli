import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SpecError } from "./errors";
import type { Handler } from "./types";

const refPattern = /^(\.{1,2}\/[^#]+)#(default|[A-Za-z_$][A-Za-z0-9_$]*)$/;

function splitRef(ref: string): { file: string; exportName: string } {
  const match = refPattern.exec(ref);

  if (!match) {
    throw new SpecError(
      `invalid handler reference "${ref}", expected "./path/file.ts#export"`,
    );
  }

  return { file: match[1]!, exportName: match[2]! };
}

/**
 * Резолвит обработчики `./file.ts#export` относительно каталога спеки.
 * Модули кэшируются по абсолютному пути: один импорт на процесс.
 */
export class HandlerRegistry {
  private readonly modules = new Map<string, Promise<Record<string, unknown>>>();

  constructor(private readonly specDir: string) {}

  async resolve(target: string | ((...args: never[]) => unknown)): Promise<Handler> {
    if (typeof target === "function") {
      return target as unknown as Handler;
    }

    if (typeof target !== "string") {
      throw new SpecError("handler must be a function or a module reference");
    }

    const { file, exportName } = splitRef(target);
    const url = pathToFileURL(resolve(this.specDir, file)).href;

    let pending = this.modules.get(url);

    if (pending === undefined) {
      pending = import(url) as Promise<Record<string, unknown>>;
      this.modules.set(url, pending);
    }

    let module: Record<string, unknown>;

    try {
      module = await pending;
    } catch (error) {
      this.modules.delete(url);
      const reason = error instanceof Error ? error.message : String(error);
      throw new SpecError(`cannot load ${file}: ${reason}`);
    }

    const candidate = exportName === "default" ? module.default : module[exportName];

    if (typeof candidate !== "function") {
      throw new SpecError(`export "${exportName}" not found in ${file}`);
    }

    return candidate as Handler;
  }
}
