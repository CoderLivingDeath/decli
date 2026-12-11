import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { runCli } from "@decli/core";
import type { CommandSpec, JsonValue } from "@decli/schema";
import {
  prepareWorkflow,
  WorkflowDefinitionError,
  WorkflowError,
  WorkflowStateError,
  type WorkflowPlan,
  type WorkflowStep,
} from "./definition";
import {
  assertRunId,
  defaultStateRoot,
  findLatestRunningRun,
  pathExists,
  readStateFile,
  workflowStatePath,
  writeStateFile,
  type StepResult,
  type WorkflowState,
} from "./state";

export interface WorkflowOptions {
  readonly workflowPath: string;
  readonly runId?: string;
  readonly stateDir?: string;
  readonly cwd?: string;
  readonly appDir?: string;
  readonly tempDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface WorkflowResult {
  readonly runId: string;
  readonly workflowId: string;
  readonly status: "completed" | "failed" | "invalid";
  readonly exitCode: 0 | 1 | 2;
  readonly steps: readonly StepResult[];
  /** Шаги, завершённые до этого вызова и пропущенные при resume. */
  readonly skipped?: readonly string[];
  readonly failedStep?: string;
  readonly error?: string;
}

const STREAM_LIMIT_BYTES = 1024 * 1024;
const REFERENCE = /\$\{steps\.([^.}]+)\.([^.}]+)\}/g;

interface Capture {
  text: string;
  truncated: boolean;
}

function captureSink(capture: Capture): { write(chunk: string): void } {
  return {
    write(chunk: string): void {
      if (capture.truncated) {
        return;
      }

      capture.text += chunk;

      if (Buffer.byteLength(capture.text, "utf8") > STREAM_LIMIT_BYTES) {
        capture.text = Buffer.from(capture.text, "utf8")
          .subarray(0, STREAM_LIMIT_BYTES)
          .toString("utf8");
        capture.truncated = true;
      }
    },
  };
}

/** Новый запуск workflow; существующий runId не перезаписывается. */
export async function runWorkflow(options: WorkflowOptions): Promise<WorkflowResult> {
  const runId = options.runId ?? randomUUID();
  let plan: WorkflowPlan | undefined;

  try {
    plan = await prepareWorkflow(options.workflowPath);
    assertRunId(runId);

    const stateDir = resolve(options.stateDir ?? defaultStateRoot());
    const path = workflowStatePath(stateDir, plan.definition.name, runId);

    if (await pathExists(path)) {
      throw new WorkflowStateError(
        `workflow run "${runId}" already exists at "${path}"`,
      );
    }

    const now = new Date().toISOString();
    const state: WorkflowState = {
      stateVersion: 1,
      runId,
      workflowId: plan.definition.name,
      workflowDigest: plan.digest,
      status: "running",
      startedAt: now,
      updatedAt: now,
      steps: [],
    };

    await writeStateFile(path, state);

    return await executePlan(plan, state, path, options);
  } catch (error) {
    if (error instanceof WorkflowError) {
      return invalidResult(runId, plan, error);
    }
    throw error;
  }
}

/** Продолжает прерванный запуск с первого незавершённого шага. */
export async function resumeWorkflow(
  options: WorkflowOptions,
): Promise<WorkflowResult> {
  let plan: WorkflowPlan | undefined;
  let runId = options.runId ?? "";

  try {
    plan = await prepareWorkflow(options.workflowPath);

    const stateDir = resolve(options.stateDir ?? defaultStateRoot());
    const selected =
      options.runId ??
      (await findLatestRunningRun(stateDir, plan.definition.name));

    if (selected === undefined) {
      throw new WorkflowStateError(
        `no running workflow run for "${plan.definition.name}" in "${stateDir}"`,
      );
    }

    runId = selected;
    assertRunId(runId);

    const path = workflowStatePath(stateDir, plan.definition.name, runId);
    const state = await readStateFile(path, {
      runId,
      workflowId: plan.definition.name,
    });

    if (state.workflowDigest !== plan.digest) {
      throw new WorkflowStateError(
        `workflow "${plan.definition.name}" changed since run "${runId}" started; state at "${path}"`,
      );
    }

    if (state.status === "completed") {
      throw new WorkflowStateError(
        `workflow "${plan.definition.name}" run "${runId}" is already completed; state at "${path}"`,
      );
    }

    if (state.status === "failed") {
      throw new WorkflowStateError(
        `workflow "${plan.definition.name}" run "${runId}" is already failed; state at "${path}"`,
      );
    }

    if (state.steps.some((step) => step.status === "failed")) {
      throw new WorkflowStateError(
        `workflow "${plan.definition.name}" run "${runId}" contains a failed step; state at "${path}"`,
      );
    }

    return await executePlan(plan, state, path, options);
  } catch (error) {
    if (error instanceof WorkflowError) {
      return invalidResult(runId, plan, error);
    }
    throw error;
  }
}

async function executePlan(
  plan: WorkflowPlan,
  state: WorkflowState,
  statePath: string,
  options: WorkflowOptions,
): Promise<WorkflowResult> {
  const completed = new Map<string, StepResult>();

  for (const result of state.steps) {
    if (result.status === "completed") {
      completed.set(result.id, result);
    }
  }

  const skipped = [...completed.keys()];

  for (const step of plan.definition.steps) {
    if (completed.has(step.id)) {
      continue;
    }

    const result = await executeWorkflowStep(plan, step, completed, options);
    state.steps.push(result);
    state.updatedAt = result.finishedAt;

    if (result.status === "failed") {
      state.status = "failed";
      state.failedStep = step.id;
      await writeStateFile(statePath, state);

      return {
        runId: state.runId,
        workflowId: state.workflowId,
        status: "failed",
        exitCode: 1,
        steps: [...state.steps],
        skipped,
        failedStep: step.id,
      };
    }

    await writeStateFile(statePath, state);
    completed.set(step.id, result);
  }

  state.status = "completed";
  state.updatedAt = new Date().toISOString();
  delete state.failedStep;
  await writeStateFile(statePath, state);

  return {
    runId: state.runId,
    workflowId: state.workflowId,
    status: "completed",
    exitCode: 0,
    steps: [...state.steps],
    skipped,
  };
}

/** Выполняет один шаг через общий путь runCli; используется статическими и сгенерированными шагами. */
export async function executeWorkflowStep(
  plan: WorkflowPlan,
  step: WorkflowStep,
  completed: ReadonlyMap<string, StepResult>,
  options: WorkflowOptions,
): Promise<StepResult> {
  const command = plan.commands.get(step.id);

  if (command === undefined) {
    throw new WorkflowDefinitionError(
      `step "${step.id}" has no resolved command`,
    );
  }

  const configRef = step.config ?? plan.definition.config;

  if (configRef === undefined) {
    throw new WorkflowDefinitionError(
      `step "${step.id}" has no config; set workflow.config or step.config`,
    );
  }

  const argv = buildArgv(step, command, completed);
  const stdout: Capture = { text: "", truncated: false };
  const stderr: Capture = { text: "", truncated: false };
  const startedAt = new Date();
  const started = Date.now();

  const exitCode = await runCli({
    configPath: resolve(plan.directory, configRef),
    argv,
    cwd: options.cwd,
    appDir: options.appDir,
    tempDir: options.tempDir,
    env: options.env,
    stdout: captureSink(stdout),
    stderr: captureSink(stderr),
  });

  const finishedAt = new Date();

  return {
    id: step.id,
    status: exitCode === 0 ? "completed" : "failed",
    exitCode,
    stdout: stdout.text,
    stderr: stderr.text,
    truncated: stdout.truncated || stderr.truncated,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: Date.now() - started,
  };
}

function buildArgv(
  step: WorkflowStep,
  command: CommandSpec,
  completed: ReadonlyMap<string, StepResult>,
): string[] {
  const argv = step.command.trim().split(/\s+/).filter(Boolean);

  for (const arg of command.args ?? []) {
    if (step.args === undefined || !Object.hasOwn(step.args, arg.name)) {
      continue;
    }

    const value = resolveValue(step.args[arg.name] as JsonValue, completed);

    for (const item of flatten(value)) {
      argv.push(formatValue(item));
    }
  }

  for (const option of command.options ?? []) {
    if (
      step.options === undefined ||
      !Object.hasOwn(step.options, option.name)
    ) {
      continue;
    }

    const value = resolveValue(
      step.options[option.name] as JsonValue,
      completed,
    );
    const flag =
      option.long !== undefined ? `--${option.long}` : `-${option.short}`;

    if (typeof value === "boolean") {
      if (value) {
        argv.push(flag);
      } else if (option.long !== undefined) {
        argv.push(`--no-${option.long}`);
      }
      continue;
    }

    for (const item of flatten(value)) {
      argv.push(flag, formatValue(item));
    }
  }

  return argv;
}

function flatten(value: JsonValue): JsonValue[] {
  return Array.isArray(value) ? value.flatMap(flatten) : [value];
}

function formatValue(value: JsonValue): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (value === null) {
    return "null";
  }

  return JSON.stringify(value);
}

function resolveValue(
  value: JsonValue,
  completed: ReadonlyMap<string, StepResult>,
): JsonValue {
  if (typeof value === "string") {
    return value.replace(REFERENCE, (_match, id: string, field: string) => {
      const result = completed.get(id);

      if (result === undefined) {
        throw new WorkflowDefinitionError(
          `reference to step "${id}" has no completed result`,
        );
      }

      switch (field) {
        case "exitCode":
          return String(result.exitCode);
        case "stdout":
          return trimTrailingNewline(result.stdout);
        case "stderr":
          return trimTrailingNewline(result.stderr);
        default:
          throw new WorkflowDefinitionError(
            `unknown result field "${field}"`,
          );
      }
    });
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveValue(item, completed));
  }

  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveValue(item as JsonValue, completed),
      ]),
    );
  }

  return value;
}

function trimTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value.slice(0, -1) : value;
}

function invalidResult(
  runId: string,
  plan: WorkflowPlan | undefined,
  error: WorkflowError,
): WorkflowResult {
  return {
    runId,
    workflowId: plan?.definition.name ?? "",
    status: "invalid",
    exitCode: 2,
    steps: [],
    error: error.message,
  };
}
