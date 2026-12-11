import { NAME_PATTERN, type CliConfig, type CommandSpec, type JsonValue } from "@decli/schema";
import {
  parseWorkflow,
  resolveCommand,
  validateStepInputs,
  type StepResult,
  type WorkflowPlan,
  type WorkflowStep,
} from "@decli/workflow";

export const PROTOCOL_VERSION = 1;
export const MAX_OUTPUT_BYTES = 16 * 1024;
export const MAX_REQUEST_BYTES = 1024 * 1024;
export const MAX_RATIONALE_LENGTH = 2000;

export type StepSource = "declared" | "generated";

export interface NextStepWorkflowStep {
  readonly id: string;
  readonly command: string;
  readonly source: "declared";
}

export interface NextStepWorkflow {
  readonly name: string;
  readonly digest: string;
  readonly steps: readonly NextStepWorkflowStep[];
}

export interface NextStepCommandArg {
  readonly name: string;
  readonly required: boolean;
}

export interface NextStepCommandOption {
  readonly name: string;
  readonly type: string;
}

export interface NextStepCommand {
  readonly path: string;
  readonly args: readonly NextStepCommandArg[];
  readonly options: readonly NextStepCommandOption[];
}

export interface NextStepHistoryEntry {
  readonly id: string;
  readonly source: StepSource;
  readonly status: "completed" | "failed";
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly durationMs: number;
}

/** Запрос следующего шага; не содержит токенов, ключей, env, cwd и путей конфигов. */
export interface NextStepRequest {
  readonly protocolVersion: 1;
  readonly runId: string;
  readonly workflow: NextStepWorkflow;
  readonly commands: readonly NextStepCommand[];
  readonly history: readonly NextStepHistoryEntry[];
  readonly lastResult: NextStepHistoryEntry;
  readonly remainingSteps: number;
  readonly limits: { readonly maxOutputBytes: number };
}

export type GenerationRequest = NextStepRequest;

export interface StepProposalAction {
  readonly id: string;
  readonly command: string;
  readonly args?: Readonly<Record<string, JsonValue>>;
  readonly options?: Readonly<Record<string, JsonValue>>;
  readonly dependsOn?: readonly string[];
  readonly rationale: string;
}

export interface StepProposal {
  readonly protocolVersion: 1;
  readonly decision: "step";
  readonly step: StepProposalAction;
}

export interface StopDecision {
  readonly protocolVersion: 1;
  readonly decision: "stop";
  readonly reason?: string;
}

export type GenerationResponse = StepProposal | StopDecision;

export type GenerationErrorKind =
  | "adapter-unavailable"
  | "malformed-response"
  | "invalid-proposal"
  | "revision-mismatch";

export class GenerationError extends Error {
  readonly kind: GenerationErrorKind;

  constructor(kind: GenerationErrorKind, message: string) {
    super(message);
    this.name = "GenerationError";
    this.kind = kind;
  }
}

export interface BuildRequestOptions {
  readonly runId: string;
  readonly plan: WorkflowPlan;
  readonly config: CliConfig;
  readonly results: readonly StepResult[];
  readonly sources: ReadonlyMap<string, StepSource>;
  readonly remainingSteps: number;
}

/** Собирает запрос только из плана и записанных результатов; потоки обрезаются. */
export function buildNextStepRequest(options: BuildRequestOptions): NextStepRequest {
  const last = options.results[options.results.length - 1];

  if (last === undefined) {
    throw new GenerationError(
      "invalid-proposal",
      "next-step request requires at least one completed step",
    );
  }

  const history: MutableHistoryEntry[] = options.results.map((result) => {
    const stdout = capOutput(result.stdout);
    const stderr = capOutput(result.stderr);

    return {
      id: result.id,
      source: options.sources.get(result.id) ?? "declared",
      status: result.status,
      exitCode: result.exitCode,
      stdout: stdout.text,
      stderr: stderr.text,
      truncated: result.truncated || stdout.truncated || stderr.truncated,
      durationMs: result.durationMs,
    };
  });

  const workflow: NextStepWorkflow = {
    name: options.plan.definition.name,
    digest: options.plan.digest,
    steps: options.plan.definition.steps.map((step) => ({
      id: step.id,
      command: step.command,
      source: "declared",
    })),
  };

  let request: NextStepRequest = {
    protocolVersion: PROTOCOL_VERSION,
    runId: options.runId,
    workflow,
    commands: collectCommands(options.config),
    history,
    lastResult: history[history.length - 1]!,
    remainingSteps: options.remainingSteps,
    limits: { maxOutputBytes: MAX_OUTPUT_BYTES },
  };

  // Сначала режем самые старые потоки: id, коды выхода и последний результат остаются.
  while (Buffer.byteLength(JSON.stringify(request), "utf8") > MAX_REQUEST_BYTES) {
    const oldest = history.find(
      (entry) => entry.stdout !== "" || entry.stderr !== "",
    );

    if (oldest === undefined) {
      break;
    }

    truncateEntry(oldest);
    request = {
      ...request,
      history,
      lastResult: history[history.length - 1]!,
    };
  }

  return request;
}

/** Разбирает только структурный ответ; free-form и неизвестные поля недопустимы. */
export function parseGenerationResponse(raw: unknown): GenerationResponse {
  if (!isPlainObject(raw)) {
    throw invalidResponse("generation response must be a JSON object");
  }

  if (raw.protocolVersion !== PROTOCOL_VERSION) {
    throw invalidResponse(
      `unsupported generation protocol version "${String(raw.protocolVersion)}"; expected ${PROTOCOL_VERSION}`,
    );
  }

  if (raw.decision === "stop") {
    assertKnownKeys(raw, ["protocolVersion", "decision", "reason"]);

    if (raw.reason !== undefined) {
      requireRationale(raw.reason, "response.reason");
    }

    return {
      protocolVersion: PROTOCOL_VERSION,
      decision: "stop",
      ...(raw.reason === undefined ? {} : { reason: raw.reason as string }),
    };
  }

  if (raw.decision === "step") {
    assertKnownKeys(raw, ["protocolVersion", "decision", "step"]);

    if (!isPlainObject(raw.step)) {
      throw invalidResponse("response.step must be an object");
    }

    assertKnownKeys(
      raw.step,
      ["id", "command", "args", "options", "dependsOn", "rationale"],
      "response.step",
    );

    const id = requireString(raw.step.id, "response.step.id");
    const command = requireString(raw.step.command, "response.step.command");
    requireRationale(raw.step.rationale, "response.step.rationale");
    const args = readInputs(raw.step.args, "response.step.args");
    const options = readInputs(raw.step.options, "response.step.options");
    const dependsOn = readDependsOn(raw.step.dependsOn);

    return {
      protocolVersion: PROTOCOL_VERSION,
      decision: "step",
      step: {
        id,
        command,
        ...(args === undefined ? {} : { args }),
        ...(options === undefined ? {} : { options }),
        ...(dependsOn === undefined ? {} : { dependsOn }),
        rationale: raw.step.rationale as string,
      },
    };
  }

  throw invalidResponse(
    `unknown generation decision "${String(raw.decision)}"`,
  );
}

export interface ProposalContext {
  readonly plan: WorkflowPlan;
  readonly config: CliConfig;
  readonly completed: ReadonlyMap<string, StepResult>;
  readonly generated: readonly WorkflowStep[];
}

/** Проверяет предложение теми же правилами, что и объявленный шаг. */
export function validateStepProposal(
  proposal: StepProposalAction,
  context: ProposalContext,
): WorkflowStep {
  if (!NAME_PATTERN.test(proposal.id)) {
    throw invalidProposal(
      `proposal id "${proposal.id}" must be kebab-case, e.g. "verify-signature"`,
    );
  }

  const step: WorkflowStep = {
    id: proposal.id,
    command: proposal.command,
    ...(proposal.args === undefined ? {} : { args: proposal.args }),
    ...(proposal.options === undefined ? {} : { options: proposal.options }),
    ...(proposal.dependsOn === undefined
      ? {}
      : { dependsOn: proposal.dependsOn }),
  };

  try {
    parseWorkflow({
      specVersion: 1,
      name: context.plan.definition.name,
      ...(context.plan.definition.config === undefined
        ? {}
        : { config: context.plan.definition.config }),
      steps: [...context.plan.definition.steps, ...context.generated, step],
    });
  } catch (error) {
    throw invalidProposal(messageOf(error));
  }

  for (const dependency of proposal.dependsOn ?? []) {
    if (!context.completed.has(dependency)) {
      throw invalidProposal(
        `proposal "${proposal.id}" depends on incomplete step "${dependency}"`,
      );
    }
  }

  const command = resolveCommand(context.config, proposal.command);

  if (command === undefined) {
    throw invalidProposal(
      `proposal "${proposal.id}" has unknown command "${proposal.command}"`,
    );
  }

  try {
    validateStepInputs(step, command);
  } catch (error) {
    throw invalidProposal(messageOf(error));
  }

  return step;
}

export function resolveProposalCommand(
  proposal: StepProposalAction,
  config: CliConfig,
): CommandSpec | undefined {
  return resolveCommand(config, proposal.command);
}

function collectCommands(config: CliConfig): NextStepCommand[] {
  const commands: NextStepCommand[] = [];

  const walk = (
    level: Readonly<Record<string, CommandSpec>>,
    prefix: string,
  ): void => {
    for (const [name, command] of Object.entries(level)) {
      const path = prefix === "" ? name : `${prefix} ${name}`;

      if (command.commands === undefined) {
        commands.push({
          path,
          args: (command.args ?? []).map((arg) => ({
            name: arg.name,
            required: arg.required === true,
          })),
          options: (command.options ?? []).map((option) => ({
            name: option.name,
            type: option.type,
          })),
        });
      } else {
        walk(command.commands, path);
      }
    }
  };

  walk(config.commands, "");

  return commands;
}

function capOutput(value: string): { text: string; truncated: boolean } {
  if (Buffer.byteLength(value, "utf8") <= MAX_OUTPUT_BYTES) {
    return { text: value, truncated: false };
  }

  return {
    text: Buffer.from(value, "utf8").subarray(0, MAX_OUTPUT_BYTES).toString("utf8"),
    truncated: true,
  };
}

interface MutableHistoryEntry {
  id: string;
  source: StepSource;
  status: "completed" | "failed";
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
}

function truncateEntry(entry: MutableHistoryEntry): void {
  entry.stdout = "";
  entry.stderr = "";
  entry.truncated = true;
}

function readInputs(
  value: unknown,
  path: string,
): Readonly<Record<string, JsonValue>> | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw invalidResponse(`${path} must be an object`);
  }

  for (const [key, item] of Object.entries(value)) {
    if (!isJsonValue(item)) {
      throw invalidResponse(`${path}.${key} must be a JSON value`);
    }
  }

  return value as Record<string, JsonValue>;
}

function readDependsOn(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.length > 0)) {
    throw invalidResponse("response.step.dependsOn must be an array of step ids");
  }

  if (new Set(value).size !== value.length) {
    throw invalidResponse("response.step.dependsOn must not contain duplicates");
  }

  return [...value];
}

function requireRationale(value: unknown, path: string): void {
  if (typeof value !== "string" || value.length === 0) {
    throw invalidResponse(`${path} must be a non-empty string`);
  }

  if (value.length > MAX_RATIONALE_LENGTH) {
    throw invalidResponse(
      `${path} must be at most ${MAX_RATIONALE_LENGTH} characters`,
    );
  }
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw invalidResponse(`${path} must be a non-empty string`);
  }

  return value;
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path = "response",
): void {
  const allowedKeys = new Set(allowed);

  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      throw invalidResponse(`${path} has unknown field "${key}"`);
    }
  }
}

function invalidResponse(message: string): GenerationError {
  return new GenerationError("malformed-response", message);
}

function invalidProposal(message: string): GenerationError {
  return new GenerationError("invalid-proposal", message);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }

  if (isPlainObject(value)) {
    return Object.values(value).every(isJsonValue);
  }

  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
