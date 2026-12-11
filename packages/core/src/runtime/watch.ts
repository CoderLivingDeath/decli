import { watch, type FSWatcher } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { resolveLocale, t } from "./i18n";
import { runCli, type RunOptions } from "./run";

export interface WatchOptions extends RunOptions {
  /** Остановить наблюдение; в раннере Ctrl+C останавливает процесс. */
  signal?: AbortSignal;
  debounceMs?: number;
}

const DEFAULT_DEBOUNCE_MS = 100;

/**
 * Перезапускает команду при изменении файла конфига.
 * Наблюдается каталог конфига, поэтому атомарные сохранения тоже ловятся.
 *
 * shortcut: Bun кэширует импортированные TS/JS-модули, поэтому watch
 * перечитывает JSON/TOML/YAML и XML, а правки TS-конфига и handler-модулей
 * требуют перезапуска процесса.
 */
export async function watchCli(options: WatchOptions): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const configPath = resolve(cwd, options.configPath);
  const stderr = options.stderr ?? process.stderr;
  const locale = options.locale ?? resolveLocale(options.env ?? process.env);
  const signal = options.signal;
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const name = basename(configPath);

  stderr.write(`${t(locale, "watchStart", configPath)}\n`);

  let lastCode = 0;
  let running = false;
  let current: Promise<void> | undefined;
  let rerunQueued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;

  const finished = new Promise<void>((resolveFinished) => {
    wake = resolveFinished;
  });

  const runOnce = async (): Promise<void> => {
    running = true;

    try {
      lastCode = await runCli({ ...options, cwd, configPath });
    } finally {
      running = false;
    }
  };

  const schedule = (): void => {
    if (signal?.aborted === true) {
      return;
    }

    if (timer !== undefined) {
      clearTimeout(timer);
    }

    timer = setTimeout(() => {
      timer = undefined;
      void rerun();
    }, debounceMs);
  };

  const rerun = async (): Promise<void> => {
    if (signal?.aborted === true) {
      return;
    }

    if (running) {
      rerunQueued = true;
      return;
    }

    stderr.write(`${t(locale, "watchRestart", configPath)}\n`);
    current = runOnce();
    await current;

    if (rerunQueued) {
      rerunQueued = false;
      schedule();
    }
  };

  let watcher: FSWatcher | undefined;

  try {
    watcher = watch(
      dirname(configPath),
      { persistent: true },
      (_event, filename) => {
        if (filename !== null && filename.toString() !== name) {
          return;
        }

        schedule();
      },
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    stderr.write(`${t(locale, "watchError", reason)}\n`);
    return runCli({ ...options, cwd, configPath });
  }

  const stop = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }

    watcher?.close();
    wake?.();
  };

  watcher.on("error", (error) => {
    stderr.write(`${t(locale, "watchError", error.message)}\n`);
    stop();
  });

  signal?.addEventListener("abort", stop, { once: true });

  current = runOnce();
  await current;

  if (rerunQueued) {
    rerunQueued = false;
    schedule();
  }

  if (signal?.aborted === true) {
    stop();
    return lastCode;
  }

  await finished;
  await current;

  return lastCode;
}