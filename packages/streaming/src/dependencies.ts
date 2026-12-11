import { AssemblyError } from "./lifecycle";

const NO_DEPENDENCIES: ReadonlySet<string> = new Set();

/**
 * Направленный граф зависимостей команд.
 * Рёбра можно объявлять до появления целевой команды.
 */
export class DependencyGraph {
  readonly #edges = new Map<string, Set<string>>();

  /** Рёбра, объявленные командой; пустое множество, если их нет. */
  dependenciesOf(commandId: string): ReadonlySet<string> {
    return this.#edges.get(commandId) ?? NO_DEPENDENCIES;
  }

  /**
   * Добавляет ребро. Повторное объявление того же ребра идемпотентно.
   * Возвращает `true`, если граф изменился.
   */
  declare(commandId: string, requires: string, eventId: string): boolean {
    if (commandId === requires) {
      throw new AssemblyError(
        "dependency_cycle",
        `command "${commandId}" cannot depend on itself`,
        { eventId, commandId },
      );
    }

    const edges = this.#edges.get(commandId);

    if (edges?.has(requires) === true) {
      return false;
    }

    const next = edges ?? new Set<string>();
    next.add(requires);

    if (this.#reaches(requires, commandId)) {
      throw new AssemblyError(
        "dependency_cycle",
        `dependency edge "${commandId}" -> "${requires}" closes a cycle`,
        { eventId, commandId },
      );
    }

    this.#edges.set(commandId, next);
    return true;
  }

  /** Новая ревизия команды начинает зависимость с чистого листа. */
  reset(commandId: string): void {
    this.#edges.delete(commandId);
  }

  /** Все зависимости уже закоммичены; неизвестная зависимость считается неготовой. */
  isSatisfied(commandId: string, isCommitted: (dependencyId: string) => boolean): boolean {
    for (const dependencyId of this.dependenciesOf(commandId)) {
      if (!isCommitted(dependencyId)) {
        return false;
      }
    }

    return true;
  }

  #reaches(from: string, target: string): boolean {
    const stack = [from];
    const seen = new Set<string>();

    while (stack.length > 0) {
      const current = stack.pop()!;

      if (current === target) {
        return true;
      }
      if (seen.has(current)) {
        continue;
      }

      seen.add(current);

      for (const next of this.#edges.get(current) ?? []) {
        stack.push(next);
      }
    }

    return false;
  }
}
