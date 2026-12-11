import type { CliConfig, CommandSpec } from "@decli/schema";
import type { CliDefinition, ScriptLanguage } from "./lifecycle";

/** Запечатанный скрипт, попавший в ревизию. */
export interface SealedScript {
  readonly scriptId: string;
  readonly language: ScriptLanguage;
  readonly source: string;
}

/** Неизменяемая ревизия команды; реестр видит её только после commit. */
export interface CommandRevision {
  readonly commandId: string;
  readonly name: string;
  readonly revision: string;
  readonly spec: CommandSpec;
  readonly scripts: readonly SealedScript[];
}

// shortcut: ревизия — `<commandId>@<n>`, заменить на sha256:... в задаче 04.5
function cloneSpec(spec: CommandSpec): CommandSpec {
  return JSON.parse(JSON.stringify(spec)) as CommandSpec;
}

function deepFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    value.forEach(deepFreeze);
    return Object.freeze(value) as T;
  }

  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    return Object.freeze(value) as T;
  }

  return value;
}

/**
 * Динамический реестр закоммиченных команд.
 * Help и dispatch работают по `toCliConfig()` и `resolve()`.
 */
export class CommandRegistry {
  readonly #latest = new Map<string, CommandRevision>();
  readonly #all = new Map<string, CommandRevision[]>();

  register(revision: CommandRevision): void {
    const current = this.#latest.get(revision.name);

    if (current !== undefined && current.commandId !== revision.commandId) {
      throw new Error(`command name "${revision.name}" is already registered`);
    }

    const frozen = deepFreeze({
      ...revision,
      spec: cloneSpec(revision.spec),
      scripts: revision.scripts.map((script) => ({ ...script })),
    });

    this.#latest.set(frozen.name, frozen);

    const history = this.#all.get(frozen.name) ?? [];
    history.push(frozen);
    this.#all.set(frozen.name, history);
  }

  /** Есть ли закоммиченная команда с таким именем. */
  has(name: string): boolean {
    return this.#latest.has(name);
  }

  /** Последняя ревизия для dispatch; `undefined`, если команда не закоммичена. */
  resolve(name: string): CommandRevision | undefined {
    return this.#latest.get(name);
  }

  /** Все ревизии команды в порядке коммита. */
  revisions(name: string): readonly CommandRevision[] {
    return this.#all.get(name) ?? [];
  }

  /** Последние ревизии всех закоммиченных команд в порядке появления. */
  list(): readonly CommandRevision[] {
    return [...this.#latest.values()];
  }

  names(): readonly string[] {
    return [...this.#latest.keys()];
  }

  /** Конфиг для help/dispatch Core; незакоммиченные команды в него не попадают. */
  toCliConfig(cli: CliDefinition): CliConfig {
    const commands: Record<string, CommandSpec> = {};

    for (const [name, revision] of this.#latest) {
      commands[name] = cloneSpec(revision.spec);
    }

    return {
      specVersion: 1,
      name: cli.name,
      ...(cli.description === undefined ? {} : { description: cli.description }),
      commands,
    };
  }
}
