import { randomUUID } from "node:crypto";

/** Потолок на каждый поток вывода: дальше буфер не растёт, флаг truncated. */
export const RUN_OUTPUT_LIMIT = 1024 * 1024;
const RUN_RETENTION_MS = 10 * 60 * 1000;
const RUN_RETENTION_COUNT = 20;

export type RunStatus = "running" | "succeeded" | "failed" | "cancelled";

export interface RunState {
  id: string;
  status: RunStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  truncated: boolean;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunInput {
  /** Ссылка на установленный пакет: `name` или `name@version`. */
  reference: string;
  /** Путь команды токенами: вложенная команда передаётся как два аргумента. */
  command: string[];
  argv: string[];
}

export interface RunManagerOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Готовая команда запуска (execPath + entry); по умолчанию resolveEntrypoint(). */
  entry?: string[];
  outputLimit?: number;
}

export interface RunManager {
  start(input: RunInput): string;
  get(id: string): RunState | undefined;
  cancel(id: string): RunState | undefined;
  close(): void;
}

interface ManagedRun {
  state: RunState;
  child?: Bun.Subprocess<"ignore", "pipe", "pipe">;
  cancelRequested: boolean;
}

interface OutputBuffer {
  chunks: Uint8Array[];
  bytes: number;
  truncated: boolean;
}

/**
 * В скомпилированном бинаре Bun.main лежит в виртуальной ФС /$bunfs,
 * поэтому запускать нужно сам исполняемый файл; в dev — bun + entry.
 */
export function resolveEntrypoint(
  options: { execPath?: string; main?: string } = {},
): string[] {
  const execPath = options.execPath ?? process.execPath;
  const main = options.main ?? Bun.main;
  if (main === "" || main.startsWith("/$bunfs/")) {
    return [execPath];
  }
  return [execPath, main];
}

export function createRunManager(options: RunManagerOptions = {}): RunManager {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const entry = options.entry ?? resolveEntrypoint();
  const limit = options.outputLimit ?? RUN_OUTPUT_LIMIT;
  const runs = new Map<string, ManagedRun>();

  function prune(): void {
    const cutoff = Date.now() - RUN_RETENTION_MS;
    const finished = [...runs.values()]
      .filter((run) => run.state.status !== "running" && run.state.finishedAt !== null)
      .sort((left, right) => left.state.finishedAt!.localeCompare(right.state.finishedAt!));

    for (const run of finished) {
      if (Date.parse(run.state.finishedAt!) < cutoff) {
        runs.delete(run.state.id);
      }
    }

    const remaining = [...runs.values()]
      .filter((run) => run.state.status !== "running")
      .sort((left, right) => left.state.finishedAt!.localeCompare(right.state.finishedAt!));
    for (const run of remaining.slice(0, Math.max(0, remaining.length - RUN_RETENTION_COUNT))) {
      runs.delete(run.state.id);
    }
  }

  function start(input: RunInput): string {
    prune();
    const id = randomUUID();
    const state: RunState = {
      id,
      status: "running",
      stdout: "",
      stderr: "",
      exitCode: null,
      truncated: false,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    const managed: ManagedRun = { state, cancelRequested: false };
    runs.set(id, managed);

    const command = [...entry, "run", input.reference, ...input.command, ...input.argv];
    const stdout: OutputBuffer = { chunks: [], bytes: 0, truncated: false };
    const stderr: OutputBuffer = { chunks: [], bytes: 0, truncated: false };

    try {
      managed.child = Bun.spawn(command, {
        cwd,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
    } catch (error) {
      state.status = "failed";
      state.exitCode = 127;
      state.stderr = `error: cannot start decli: ${error instanceof Error ? error.message : String(error)}\n`;
      state.finishedAt = new Date().toISOString();
      return id;
    }

    const child = managed.child;
    void Promise.all([
      drain(child.stdout, stdout, limit),
      drain(child.stderr, stderr, limit),
      child.exited,
    ]).then(([, , exitCode]) => {
      state.stdout = decode(stdout.chunks);
      state.stderr = decode(stderr.chunks);
      state.truncated = stdout.truncated || stderr.truncated;
      state.exitCode = exitCode;
      state.status = managed.cancelRequested
        ? "cancelled"
        : exitCode === 0
          ? "succeeded"
          : "failed";
      state.finishedAt = new Date().toISOString();
    });

    return id;
  }

  function get(id: string): RunState | undefined {
    const run = runs.get(id);
    return run === undefined ? undefined : { ...run.state };
  }

  function cancel(id: string): RunState | undefined {
    const run = runs.get(id);
    if (run === undefined) {
      return undefined;
    }
    if (run.state.status === "running") {
      run.cancelRequested = true;
      run.child?.kill();
    }
    return { ...run.state };
  }

  return {
    start,
    get,
    cancel,
    close: () => {
      for (const run of runs.values()) {
        if (run.state.status === "running") {
          run.cancelRequested = true;
          run.child?.kill();
        }
      }
    },
  };
}

async function drain(
  stream: ReadableStream<Uint8Array>,
  buffer: OutputBuffer,
  limit: number,
): Promise<void> {
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      if (buffer.bytes >= limit) {
        buffer.truncated = true;
        continue;
      }
      const room = limit - buffer.bytes;
      if (value.byteLength > room) {
        buffer.chunks.push(value.subarray(0, room));
        buffer.bytes = limit;
        buffer.truncated = true;
        continue;
      }
      buffer.chunks.push(value);
      buffer.bytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

function decode(chunks: Uint8Array[]): string {
  return Buffer.concat(chunks).toString("utf8");
}
