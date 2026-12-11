import { randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { WorkflowStateError } from "./definition";

export const STATE_VERSION = 1;

export type WorkflowStatus = "running" | "completed" | "failed";
export type StepStatus = "completed" | "failed";

export interface StepResult {
  readonly id: string;
  readonly status: StepStatus;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
}

export interface WorkflowState {
  stateVersion: 1;
  runId: string;
  workflowId: string;
  workflowDigest: string;
  status: WorkflowStatus;
  startedAt: string;
  updatedAt: string;
  steps: StepResult[];
  failedStep?: string;
}

export interface DefaultStateRootOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Каталог состояния приложения; cwd проекта сюда не входит. */
export function defaultStateRoot(
  options: DefaultStateRootOptions = {},
): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;

  if (platform === "win32") {
    const localAppData =
      env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
    return join(localAppData, "decli", "workflows");
  }

  if (platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "decli", "workflows");
  }

  const dataHome = env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(dataHome, "decli", "workflows");
}

export function assertRunId(runId: string): void {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId) ||
    runId === "." ||
    runId === ".."
  ) {
    throw new WorkflowStateError(
      `invalid workflow run id "${runId}"; use letters, digits, dot, dash or underscore`,
    );
  }
}

export function workflowStatePath(
  stateDir: string,
  workflowId: string,
  runId: string,
): string {
  return join(stateDir, workflowId, `${runId}.json`);
}

/** Новейший запуск workflow со статусом running; отсутствие каталога — не ошибка. */
export async function findLatestRunningRun(
  stateDir: string,
  workflowId: string,
): Promise<string | undefined> {
  const dir = join(stateDir, workflowId);
  let entries: string[];

  try {
    entries = await readdir(dir);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    const reason = error instanceof Error ? error.message : String(error);
    throw new WorkflowStateError(
      `cannot list workflow state "${dir}": ${reason}`,
    );
  }

  let latest: { readonly runId: string; readonly updatedAt: string } | undefined;

  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }

    try {
      const raw = JSON.parse(
        await readFile(join(dir, entry), "utf8"),
      ) as Record<string, unknown>;

      if (
        raw.stateVersion !== STATE_VERSION ||
        raw.workflowId !== workflowId ||
        raw.status !== "running" ||
        typeof raw.updatedAt !== "string"
      ) {
        continue;
      }

      if (latest === undefined || raw.updatedAt > latest.updatedAt) {
        latest = { runId: entry.slice(0, -".json".length), updatedAt: raw.updatedAt };
      }
    } catch {
      // Повреждённый или посторонний файл не мешает выбрать другой запуск.
    }
  }

  return latest?.runId;
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}

export async function writeStateFile(
  path: string,
  state: WorkflowState,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });

  const temporary = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    const reason = error instanceof Error ? error.message : String(error);
    throw new WorkflowStateError(
      `cannot write workflow state "${path}": ${reason}`,
    );
  }
}

export interface ExpectedState {
  readonly runId: string;
  readonly workflowId: string;
}

export async function readStateFile(
  path: string,
  expected: ExpectedState,
): Promise<WorkflowState> {
  let text: string;

  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) {
      throw new WorkflowStateError(
        `workflow run "${expected.runId}" not found at "${path}"`,
      );
    }

    const reason = error instanceof Error ? error.message : String(error);
    throw new WorkflowStateError(
      `cannot read workflow state "${path}" for run "${expected.runId}": ${reason}`,
    );
  }

  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new WorkflowStateError(
      `corrupt workflow state "${path}" for run "${expected.runId}": ${reason}`,
    );
  }

  if (!isPlainObject(raw)) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}" for run "${expected.runId}": expected an object`,
    );
  }

  if (raw.stateVersion !== STATE_VERSION) {
    throw new WorkflowStateError(
      `incompatible workflow state "${path}" for run "${expected.runId}": unsupported state version ${String(raw.stateVersion)}; expected ${STATE_VERSION}`,
    );
  }

  if (raw.runId !== expected.runId) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}": run id "${String(raw.runId)}" does not match "${expected.runId}"`,
    );
  }

  if (raw.workflowId !== expected.workflowId) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}": workflow id "${String(raw.workflowId)}" does not match "${expected.workflowId}"`,
    );
  }

  if (
    raw.status !== "running" &&
    raw.status !== "completed" &&
    raw.status !== "failed"
  ) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}": invalid status "${String(raw.status)}"`,
    );
  }

  if (
    typeof raw.workflowDigest !== "string" ||
    typeof raw.startedAt !== "string" ||
    typeof raw.updatedAt !== "string" ||
    !Array.isArray(raw.steps)
  ) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}": missing required fields`,
    );
  }

  const steps = raw.steps.map((item, index) => readStepResult(item, path, index));

  return {
    stateVersion: STATE_VERSION,
    runId: expected.runId,
    workflowId: expected.workflowId,
    workflowDigest: raw.workflowDigest,
    status: raw.status,
    startedAt: raw.startedAt,
    updatedAt: raw.updatedAt,
    steps,
    ...(typeof raw.failedStep === "string"
      ? { failedStep: raw.failedStep }
      : {}),
  };
}

function readStepResult(
  value: unknown,
  path: string,
  index: number,
): StepResult {
  if (!isPlainObject(value)) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}": steps[${index}] must be an object`,
    );
  }

  if (
    typeof value.id !== "string" ||
    (value.status !== "completed" && value.status !== "failed") ||
    typeof value.exitCode !== "number" ||
    typeof value.stdout !== "string" ||
    typeof value.stderr !== "string" ||
    typeof value.truncated !== "boolean" ||
    typeof value.startedAt !== "string" ||
    typeof value.finishedAt !== "string" ||
    typeof value.durationMs !== "number"
  ) {
    throw new WorkflowStateError(
      `corrupt workflow state "${path}": steps[${index}] is invalid`,
    );
  }

  return {
    id: value.id,
    status: value.status,
    exitCode: value.exitCode,
    stdout: value.stdout,
    stderr: value.stderr,
    truncated: value.truncated,
    startedAt: value.startedAt,
    finishedAt: value.finishedAt,
    durationMs: value.durationMs,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
