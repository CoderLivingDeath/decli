import type { HookSpec } from "../config/schema";
import type { HandlerRegistry } from "./handlers";

export interface ResolvedHook {
  event: HookSpec["event"];
  priority: number;
  order: number;
  handler: (ctx: unknown) => unknown;
}

export interface ErrorOverride {
  message?: string;
  exitCode?: number;
}

export async function resolveHooks(
  specs: readonly HookSpec[],
  registry: HandlerRegistry,
): Promise<ResolvedHook[]> {
  const resolved: ResolvedHook[] = [];

  for (const [order, spec] of specs.entries()) {
    const handler = await registry.resolve(spec.handler);
    resolved.push({
      event: spec.event,
      priority: spec.priority ?? 0,
      order,
      handler: handler as unknown as (ctx: unknown) => unknown,
    });
  }

  return resolved.sort(
    (left, right) => right.priority - left.priority || left.order - right.order,
  );
}

export async function runLifecycleHooks(
  hooks: readonly ResolvedHook[],
  event: "beforeParse" | "afterParse" | "beforeRun" | "afterRun",
  context: unknown,
): Promise<void> {
  for (const hook of hooks) {
    if (hook.event === event) {
      await hook.handler(context);
    }
  }
}

export async function collectHelp(
  hooks: readonly ResolvedHook[],
  context: unknown,
): Promise<string | undefined> {
  for (const hook of hooks) {
    if (hook.event === "help") {
      const result = await hook.handler(context);
      if (typeof result === "string") {
        return result;
      }
    }
  }

  return undefined;
}

/**
 * Логирование синхронное: hook может подавить вывод, вернув `false`.
 * Промисы здесь не ожидаются — `log` вызывается из синхронного кода.
 */
export function runLogHooks(hooks: readonly ResolvedHook[], context: unknown): boolean {
  for (const hook of hooks) {
    if (hook.event === "log") {
      const result = hook.handler(context);
      if (result === false) {
        return true;
      }
    }
  }

  return false;
}

export async function runErrorHooks(
  hooks: readonly ResolvedHook[],
  context: unknown,
): Promise<ErrorOverride | undefined> {
  for (const hook of hooks) {
    if (hook.event === "onError") {
      const result = await hook.handler(context);

      if (result !== null && typeof result === "object") {
        const override = result as { message?: unknown; exitCode?: unknown };
        const value: ErrorOverride = {};

        if (typeof override.message === "string") {
          value.message = override.message;
        }
        if (typeof override.exitCode === "number") {
          value.exitCode = override.exitCode;
        }

        return value;
      }
    }
  }

  return undefined;
}
