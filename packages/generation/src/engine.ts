import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  configSchema,
  loadConfig,
  toIssues,
  type CliConfig,
} from "@decli/schema";
import {
  assertRunId,
  canonicalDigest,
  defaultStateRoot,
  executeWorkflowStep,
  pathExists,
  prepareWorkflow,
  workflowStatePath,
  writeStateFile,
  WorkflowDefinitionError,
  WorkflowError,
  WorkflowStateError,
  type StepResult,
  type WorkflowOptions,
  type WorkflowPlan,
  type WorkflowState,
  type WorkflowStep,
} from "@decli/workflow";
import { freezeRequest, type GenerationAdapter } from "./adapter";
import {
  buildNextStepRequest,
  GenerationError,
  parseGenerationResponse,
  resolveProposalCommand,
  validateStepProposal,
  type GenerationErrorKind,
  type StepSource,
} from "./contract";
import { loadAdaptiveDocument } from "./document";
import { createAdapter } from "./http-adapter";

export type AdaptiveErrorKind = GenerationErrorKind | "invalid-document";

export interface AdaptiveError {
  readonly kind: AdaptiveErrorKind;
  readonly message: string;
}

export type StopReason = "stop" | "max-steps";

export interface AdaptiveWorkflowOptions extends WorkflowOptions {
  /** Подмена адаптера для тестов; иначе берётся из generation.adapter. */
  readonly adapter?: GenerationAdapter;
}

export interface AdaptiveWorkflowResult {
  readonly runId: string;
  readonly workflowId: string;
  readonly status: "completed" | "failed" | "invalid";
  readonly exitCode: 0 | 1 | 2;
  readonly steps: readonly StepResult[];
  readonly generatedStepIds: readonly string[];
  readonly stopReason?: StopReason;
  readonly failedStep?: string;
  readonly error?: AdaptiveError;
}

interface PinnedRevision {
  readonly workflowPath: string;
  readonly workflowDigest: string;
  readonly configPath: string;
  readonly configDigest: string;
  readonly config: CliConfig;
}

/**
 * Выполняет обычный workflow, затем спрашивает адаптер о каждом следующем шаге.
 * Адаптер получает только запрос: команды исполняет и state пишет этот клиент.
 */
export async function runAdaptiveWorkflow(
  options: AdaptiveWorkflowOptions,
): Promise<AdaptiveWorkflowResult> {
  const runId = options.runId ?? randomUUID();
  let plan: WorkflowPlan | undefined;

  try {
    const document = await loadAdaptiveDocument(options.workflowPath);

    if (document === undefined) {
      throw new WorkflowDefinitionError(
        "adaptive workflow requires a generation block",
      );
    }

    plan = {
      ...(await prepareWorkflow(options.workflowPath, document.definition)),
      digest: document.digest,
    };
    const pinned = await pinRevision(plan);
    const adapter =
      options.adapter ??
      createAdapter(document.generation, { env: options.env });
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

    return await executeAdaptive(
      plan,
      pinned,
      state,
      path,
      options,
      adapter,
      document.generation.maxSteps,
    );
  } catch (error) {
    if (error instanceof WorkflowError) {
      return {
        runId,
        workflowId: plan?.definition.name ?? "",
        status: "invalid",
        exitCode: 2,
        steps: [],
        generatedStepIds: [],
        error: { kind: "invalid-document", message: error.message },
      };
    }

    throw error;
  }
}

async function executeAdaptive(
  plan: WorkflowPlan,
  pinned: PinnedRevision,
  state: WorkflowState,
  statePath: string,
  options: AdaptiveWorkflowOptions,
  adapter: GenerationAdapter,
  maxSteps: number,
): Promise<AdaptiveWorkflowResult> {
  const completed = new Map<string, StepResult>();
  const sources = new Map<string, StepSource>();

  for (const step of plan.definition.steps) {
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
        generatedStepIds: [],
        failedStep: step.id,
      };
    }

    await writeStateFile(statePath, state);
    completed.set(step.id, result);
    sources.set(step.id, "declared");
  }

  const generated: WorkflowStep[] = [];
  const generatedStepIds: string[] = [];
  let remaining = maxSteps;

  while (true) {
    if (remaining === 0) {
      return complete(state, statePath, generatedStepIds, "max-steps");
    }

    const request = freezeRequest(
      buildNextStepRequest({
        runId: state.runId,
        plan,
        config: pinned.config,
        results: [...completed.values()],
        sources,
        remainingSteps: remaining,
      }),
    );

    let raw: unknown;

    try {
      raw = await adapter.propose(request);
    } catch (error) {
      return failGeneration(
        state,
        statePath,
        generatedStepIds,
        error instanceof GenerationError ? error.kind : "adapter-unavailable",
        `adapter "${adapter.id}" failed: ${messageOf(error)}`,
      );
    }

    let response;

    try {
      response = parseGenerationResponse(raw);
    } catch (error) {
      return failGeneration(
        state,
        statePath,
        generatedStepIds,
        error instanceof GenerationError ? error.kind : "malformed-response",
        messageOf(error),
      );
    }

    if (response.decision === "stop") {
      return complete(state, statePath, generatedStepIds, "stop");
    }

    let step: WorkflowStep;

    try {
      step = validateStepProposal(response.step, {
        plan,
        config: pinned.config,
        completed,
        generated,
      });
    } catch (error) {
      return failGeneration(
        state,
        statePath,
        generatedStepIds,
        error instanceof GenerationError ? error.kind : "invalid-proposal",
        messageOf(error),
      );
    }

    try {
      await assertRevisionUnchanged(pinned);
    } catch (error) {
      return failGeneration(
        state,
        statePath,
        generatedStepIds,
        error instanceof GenerationError ? error.kind : "revision-mismatch",
        messageOf(error),
      );
    }

    const command = resolveProposalCommand(response.step, pinned.config);

    if (command === undefined) {
      return failGeneration(
        state,
        statePath,
        generatedStepIds,
        "invalid-proposal",
        `proposal "${step.id}" has unknown command "${step.command}"`,
      );
    }

    const augmentedPlan: WorkflowPlan = {
      ...plan,
      commands: new Map([...plan.commands, [step.id, command]]),
    };
    const result = await executeWorkflowStep(
      augmentedPlan,
      step,
      completed,
      options,
    );

    state.steps.push(result);
    state.updatedAt = result.finishedAt;
    generated.push(step);
    generatedStepIds.push(step.id);
    remaining -= 1;
    sources.set(step.id, "generated");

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
        generatedStepIds: [...generatedStepIds],
        failedStep: step.id,
      };
    }

    await writeStateFile(statePath, state);
    completed.set(step.id, result);
  }
}

async function complete(
  state: WorkflowState,
  statePath: string,
  generatedStepIds: readonly string[],
  stopReason: StopReason,
): Promise<AdaptiveWorkflowResult> {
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
    generatedStepIds: [...generatedStepIds],
    stopReason,
  };
}

async function failGeneration(
  state: WorkflowState,
  statePath: string,
  generatedStepIds: readonly string[],
  kind: GenerationErrorKind,
  message: string,
): Promise<AdaptiveWorkflowResult> {
  state.status = "failed";
  state.updatedAt = new Date().toISOString();
  delete state.failedStep;
  await writeStateFile(statePath, state);

  return {
    runId: state.runId,
    workflowId: state.workflowId,
    status: "failed",
    exitCode: 1,
    steps: [...state.steps],
    generatedStepIds: [...generatedStepIds],
    error: { kind, message },
  };
}

async function pinRevision(plan: WorkflowPlan): Promise<PinnedRevision> {
  const configRef = plan.definition.config;

  if (configRef === undefined) {
    throw new WorkflowDefinitionError(
      "generated steps require workflow.config; per-step config cannot be proposed",
    );
  }

  const configPath = resolve(plan.directory, configRef);
  let text: string;

  try {
    text = await readFile(configPath, "utf8");
  } catch (error) {
    throw new WorkflowDefinitionError(
      `cannot read config "${configPath}": ${messageOf(error)}`,
    );
  }

  let raw: unknown;

  try {
    raw = await loadConfig(configPath);
  } catch (error) {
    throw new WorkflowDefinitionError(
      `cannot load config "${configPath}": ${messageOf(error)}`,
    );
  }

  const parsed = configSchema.safeParse(raw);

  if (!parsed.success) {
    const details = toIssues(parsed.error)
      .map((issue) => `  ${issue.path || "<root>"}: ${issue.message}`)
      .join("\n");
    throw new WorkflowDefinitionError(
      `invalid config "${configPath}":\n${details}`,
    );
  }

  return {
    workflowPath: plan.workflowPath,
    workflowDigest: plan.digest,
    configPath,
    configDigest: sha256(text),
    config: parsed.data,
  };
}

/** Генератор не выбирает ревизию: проверяем тот же документ и конфиг, что и на старте. */
async function assertRevisionUnchanged(pinned: PinnedRevision): Promise<void> {
  // Подпись ревизии установленного пакета проверяется при установке; генератор не выбирает ревизию.
  try {
    if (canonicalDigest(await loadConfig(pinned.workflowPath)) !== pinned.workflowDigest) {
      throw new GenerationError(
        "revision-mismatch",
        "workflow document changed since the run started",
      );
    }

    if (sha256(await readFile(pinned.configPath, "utf8")) !== pinned.configDigest) {
      throw new GenerationError(
        "revision-mismatch",
        "workflow config changed since the run started",
      );
    }
  } catch (error) {
    if (error instanceof GenerationError) {
      throw error;
    }

    throw new GenerationError(
      "revision-mismatch",
      `cannot verify the pinned revision: ${messageOf(error)}`,
    );
  }
}

function sha256(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
