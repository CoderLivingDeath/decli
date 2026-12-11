import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  defaultStateRoot,
  loadWorkflow,
  workflowDigest,
  workflowStatePath,
} from "../../packages/workflow/src/index";

const root = fileURLToPath(new URL("../..", import.meta.url));
const fixtures = join(root, "tests", "fixtures", "workflow");
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Workspace {
  readonly root: string;
  readonly work: string;
  readonly stateDir: string;
  readonly env: Record<string, string | undefined>;
}

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function makeWorkspace(): Promise<Workspace> {
  const base = await mkdtemp(join(tmpdir(), "decli-workflow-cli-"));
  dirs.push(base);
  const work = join(base, "work");
  await mkdir(work, { recursive: true });

  const env = {
    ...process.env,
    LOCALAPPDATA: base,
    XDG_DATA_HOME: base,
    HOME: base,
  };

  return {
    root: base,
    work,
    stateDir: defaultStateRoot({ env }),
    env,
  };
}

function runCli(workspace: Workspace, ...args: string[]): CliResult {
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      join(root, "apps", "client", "src", "bin", "decli.ts"),
      ...args,
    ],
    cwd: workspace.work,
    stdout: "pipe",
    stderr: "pipe",
    env: workspace.env,
  });

  const decoder = new TextDecoder();

  return {
    code: result.exitCode ?? -1,
    stdout: decoder.decode(result.stdout),
    stderr: decoder.decode(result.stderr),
  };
}

async function calls(workspace: Workspace): Promise<string[]> {
  try {
    return (await readFile(join(workspace.work, "calls.log"), "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function writeRunningState(
  workflowPath: string,
  stateDir: string,
  runId: string,
  completed: readonly string[],
): Promise<string> {
  const definition = await loadWorkflow(workflowPath);
  const now = new Date().toISOString();
  const path = workflowStatePath(stateDir, definition.name, runId);

  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify(
      {
        stateVersion: 1,
        runId,
        workflowId: definition.name,
        workflowDigest: workflowDigest(definition),
        status: "running",
        startedAt: now,
        updatedAt: now,
        steps: completed.map((id) => ({
          id,
          status: "completed",
          exitCode: 0,
          stdout: "",
          stderr: "",
          truncated: false,
          startedAt: now,
          finishedAt: now,
          durationMs: 1,
        })),
      },
      null,
      2,
    ),
    "utf8",
  );

  return path;
}

function runIdOf(stdout: string, workflowId: string): string {
  const match = stdout.match(
    new RegExp(`workflow ${workflowId} run (\\S+) completed`),
  );
  const runId = match?.[1];
  expect(typeof runId).toBe("string");
  return runId!;
}

describe("decli workflow", () => {
  test("runs three steps in order and reports each result", async () => {
    const workspace = await makeWorkspace();
    const result = runCli(
      workspace,
      "workflow",
      "run",
      join(fixtures, "three-steps.json"),
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("step inspect completed (exit 0)");
    expect(result.stdout).toContain("step prepare completed (exit 0)");
    expect(result.stdout).toContain("step verify completed (exit 0)");
    expect(await calls(workspace)).toEqual(["inspect", "prepare", "verify"]);

    const runId = runIdOf(result.stdout, "three");
    expect(result.stdout).toContain(`workflow three run ${runId} completed`);
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "three", runId))).isFile(),
    ).toBe(true);
  });

  test("resumes an interrupted run without repeating completed steps", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const statePath = await writeRunningState(
      workflowPath,
      workspace.stateDir,
      "run-interrupted",
      ["inspect", "prepare"],
    );

    const resumed = runCli(workspace, "workflow", "resume", workflowPath);

    expect(resumed.code).toBe(0);
    expect(resumed.stdout).toContain("step inspect skipped (exit 0)");
    expect(resumed.stdout).toContain("step prepare skipped (exit 0)");
    expect(resumed.stdout).toContain("step verify completed (exit 0)");
    expect(resumed.stdout).toContain("workflow three run run-interrupted completed");
    expect(await calls(workspace)).toEqual(["verify"]);

    const state = JSON.parse(await readFile(statePath, "utf8")) as {
      status: string;
      steps: Array<{ id: string }>;
    };
    expect(state.status).toBe("completed");
    expect(state.steps.map((step) => step.id)).toEqual([
      "inspect",
      "prepare",
      "verify",
    ]);

    const repeated = runCli(
      workspace,
      "workflow",
      "resume",
      workflowPath,
      "--run",
      "run-interrupted",
    );

    expect(repeated.code).toBe(2);
    expect(repeated.stderr).toContain("already completed");
    expect(await calls(workspace)).toEqual(["verify"]);
  });

  test("stops on a failed step with exit code 1", async () => {
    const workspace = await makeWorkspace();
    const result = runCli(
      workspace,
      "workflow",
      "run",
      join(fixtures, "failing-middle.json"),
    );

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("step inspect completed (exit 0)");
    expect(result.stdout).toContain("step prepare failed (exit 3)");
    expect(result.stdout).not.toContain("step verify");
    expect(result.stdout).toMatch(/workflow failing run \S+ failed/);
    expect(result.stderr).toContain("intentional failure");
    expect(await calls(workspace)).toEqual(["inspect", "fail:prepare"]);
  });

  test("rejects an invalid definition with exit code 2 and runs no step", async () => {
    const workspace = await makeWorkspace();
    const result = runCli(
      workspace,
      "workflow",
      "run",
      join(fixtures, "duplicate-id.json"),
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('duplicate step id "inspect"');
    expect(result.stdout).toBe("");
    expect(await calls(workspace)).toEqual([]);
  });

  test("keeps state separate between runs and workflows", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");

    const first = runCli(workspace, "workflow", "run", workflowPath);
    const second = runCli(workspace, "workflow", "run", workflowPath);

    expect(first.code).toBe(0);
    expect(second.code).toBe(0);

    const firstId = runIdOf(first.stdout, "three");
    const secondId = runIdOf(second.stdout, "three");
    expect(firstId).not.toBe(secondId);
    expect(await calls(workspace)).toEqual([
      "inspect",
      "prepare",
      "verify",
      "inspect",
      "prepare",
      "verify",
    ]);
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "three", firstId))).isFile(),
    ).toBe(true);
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "three", secondId))).isFile(),
    ).toBe(true);

    const otherPath = join(workspace.root, "other.json");
    await writeFile(
      otherPath,
      JSON.stringify({
        specVersion: 1,
        name: "other",
        config: join(fixtures, "cli.ts"),
        steps: [
          { id: "inspect", command: "record", args: { label: "other" } },
        ],
      }),
      "utf8",
    );

    const other = runCli(workspace, "workflow", "run", otherPath);

    expect(other.code).toBe(0);
    const otherId = runIdOf(other.stdout, "other");
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "other", otherId))).isFile(),
    ).toBe(true);
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "three", firstId))).isFile(),
    ).toBe(true);
    expect(await calls(workspace)).toContain("other");
  });
});
