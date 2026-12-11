import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StepProposal, StopDecision } from "../../packages/generation/src/index";
import { workflowStatePath } from "../../packages/workflow/src/index";

export const fixtures = fileURLToPath(
  new URL("../fixtures/generation", import.meta.url),
);

const dirs: string[] = [];

export interface Workspace {
  readonly root: string;
  readonly cwd: string;
  readonly stateDir: string;
  readonly workflowPath: string;
  readonly configPath: string;
}

export async function makeWorkspace(): Promise<Workspace> {
  const root = await mkdtemp(join(tmpdir(), "decli-generation-"));
  dirs.push(root);
  const cwd = join(root, "work");
  const stateDir = join(root, "state");
  await mkdir(cwd, { recursive: true });

  return {
    root,
    cwd,
    stateDir,
    workflowPath: join(fixtures, "adaptive.json"),
    configPath: join(fixtures, "cli.ts"),
  };
}

export async function cleanup(): Promise<void> {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
}

export async function calls(cwd: string): Promise<string[]> {
  try {
    return (await readFile(join(cwd, "calls.log"), "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function readState(
  workspace: Workspace,
  runId: string,
  workflowId = "generation",
): Promise<{
  status: string;
  failedStep?: string;
  steps: Array<{ id: string; status: string }>;
}> {
  return JSON.parse(
    await readFile(
      workflowStatePath(workspace.stateDir, workflowId, runId),
      "utf8",
    ),
  ) as {
    status: string;
    failedStep?: string;
    steps: Array<{ id: string; status: string }>;
  };
}

/** Минимальный валидный generation-блок для временных adaptive-документов. */
export function generation(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    adapter: "http",
    endpoint: "https://generator.example/v1/next-step",
    timeoutMs: 30000,
    maxSteps: 8,
    ...overrides,
  };
}

export function proposal(
  overrides: Partial<StepProposal["step"]> = {},
): StepProposal {
  return {
    protocolVersion: 1,
    decision: "step",
    step: {
      id: "verify",
      command: "check",
      args: { target: "artifact" },
      options: { strict: true },
      rationale: "the build succeeded but the artifact was not checked",
      ...overrides,
    },
  };
}

export function stop(reason?: string): StopDecision {
  return {
    protocolVersion: 1,
    decision: "stop",
    ...(reason === undefined ? {} : { reason }),
  };
}
