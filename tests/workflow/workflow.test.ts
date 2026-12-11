import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  defaultStateRoot,
  loadWorkflow,
  resumeWorkflow,
  runWorkflow,
  workflowDigest,
  workflowStatePath,
  writeStateFile,
  type WorkflowState,
  type WorkflowStatus,
} from "../../packages/workflow/src/index";

const fixtures = fileURLToPath(new URL("../fixtures/workflow", import.meta.url));
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Workspace {
  readonly root: string;
  readonly cwd: string;
  readonly stateDir: string;
}

async function makeWorkspace(): Promise<Workspace> {
  const root = await mkdtemp(join(tmpdir(), "decli-workflow-"));
  dirs.push(root);
  const cwd = join(root, "work");
  const stateDir = join(root, "state");
  await mkdir(cwd, { recursive: true });
  return { root, cwd, stateDir };
}

async function calls(cwd: string): Promise<string[]> {
  try {
    return (await readFile(join(cwd, "calls.log"), "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

interface StateOverrides {
  readonly status?: WorkflowStatus;
  readonly failedStep?: string;
  readonly failedSteps?: readonly string[];
}

async function writeState(
  workflowPath: string,
  stateDir: string,
  runId: string,
  completed: readonly string[],
  overrides: StateOverrides = {},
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
        status: overrides.status ?? "running",
        startedAt: now,
        updatedAt: now,
        ...(overrides.failedStep === undefined
          ? {}
          : { failedStep: overrides.failedStep }),
        steps: [
          ...completed.map((id) => stepRecord(id, "completed")),
          ...(overrides.failedSteps ?? []).map((id) => stepRecord(id, "failed")),
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  return path;
}

function stepRecord(id: string, status: "completed" | "failed") {
  const now = new Date().toISOString();

  return {
    id,
    status,
    exitCode: status === "completed" ? 0 : 1,
    stdout: "",
    stderr: "",
    truncated: false,
    startedAt: now,
    finishedAt: now,
    durationMs: 1,
  };
}

async function installStateFixture(
  name: string,
  stateDir: string,
  workflowId: string,
  runId: string,
): Promise<string> {
  const path = workflowStatePath(stateDir, workflowId, runId);

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, await readFile(join(fixtures, name), "utf8"), "utf8");

  return path;
}

async function setUpdatedAt(path: string, updatedAt: string): Promise<void> {
  const state = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  state.updatedAt = updatedAt;
  await writeFile(path, JSON.stringify(state, null, 2), "utf8");
}

describe("workflow definition", () => {
  test("rejects duplicate step ids before running any step", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "duplicate-id.json"),
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain('duplicate step id "inspect"');
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("rejects a forward dependency before running any step", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "forward-dependency.json"),
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain("forward dependency");
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("rejects a dependency cycle before running any step", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "cycle.json"),
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain("dependency cycle");
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("rejects a step whose command is missing", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "missing-command.json"),
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain('unknown command "nope"');
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("rejects an unknown field before running any step", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "unknown-field.json"),
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain('unknown field "retries"');
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("rejects a reference to a later step before running any step", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "bad-reference.json"),
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain('references later step "prepare"');
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("loads the same run plan from TOML, YAML and TS", async () => {
    const workflowPaths = ["toml", "yaml", "ts"].map((extension) =>
      join(fixtures, `two-steps.${extension}`),
    );
    const definitions = await Promise.all(workflowPaths.map(loadWorkflow));
    const [toml, yaml, typescript] = definitions;

    expect(toml).toEqual(yaml);
    expect(typescript).toEqual(toml);
    expect(toml?.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);

    const workspace = await makeWorkspace();

    for (const workflowPath of workflowPaths) {
      const result = await runWorkflow({
        workflowPath,
        cwd: workspace.cwd,
        stateDir: workspace.stateDir,
      });

      expect(result.status).toBe("completed");
      expect(result.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
    }

    expect(await calls(workspace.cwd)).toEqual([
      "inspect",
      "prepare",
      "inspect",
      "prepare",
      "inspect",
      "prepare",
    ]);
  });
});

describe("workflow execution", () => {
  test("runs steps sequentially and records their results", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "three-steps.json"),
      runId: "run-one",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.steps.map((step) => step.id)).toEqual([
      "inspect",
      "prepare",
      "verify",
    ]);
    expect(result.steps.every((step) => step.status === "completed")).toBe(true);
    expect(result.steps[0]?.stderr).toContain("recorded inspect");
    expect(await calls(workspace.cwd)).toEqual(["inspect", "prepare", "verify"]);

    const statePath = workflowStatePath(workspace.stateDir, "three", "run-one");
    const state = JSON.parse(await readFile(statePath, "utf8")) as {
      status: string;
      runId: string;
      steps: Array<{ id: string; status: string }>;
    };

    expect(state.status).toBe("completed");
    expect(state.runId).toBe("run-one");
    expect(state.steps.map((step) => step.id)).toEqual([
      "inspect",
      "prepare",
      "verify",
    ]);

    expect(await stat(join(workspace.cwd, "three", "run-one.json")).catch(() => undefined)).toBeUndefined();
  });

  test("persists each completed step before the next one starts", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "durable.json");
    const statePath = workflowStatePath(workspace.stateDir, "durable", "run-durable");

    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "durable",
        config: join(fixtures, "cli.ts"),
        steps: [
          { id: "one", command: "record", args: { label: "one" } },
          {
            id: "two",
            command: "check-state",
            args: { path: statePath, step: "one" },
          },
          { id: "three", command: "record", args: { label: "three" } },
        ],
      }),
      "utf8",
    );

    const result = await runWorkflow({
      workflowPath,
      runId: "run-durable",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(await calls(workspace.cwd)).toEqual(["one", "three"]);
  });

  test("makes completed step results available to later steps", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "references.json");

    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "references",
        config: join(fixtures, "cli.ts"),
        steps: [
          { id: "one", command: "record", args: { label: "source" } },
          {
            id: "two",
            command: "record",
            args: { label: "ref:${steps.one.stderr}" },
          },
        ],
      }),
      "utf8",
    );

    const result = await runWorkflow({
      workflowPath,
      runId: "run-references",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("completed");
    expect(await calls(workspace.cwd)).toEqual([
      "source",
      "ref:info: recorded source",
    ]);
  });

  test("stops on a failed middle step and does not run later steps", async () => {
    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "failing-middle.json"),
      runId: "run-failed",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.failedStep).toBe("prepare");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
    expect(result.steps[1]?.exitCode).toBe(3);
    expect(result.steps[1]?.stderr).toContain("intentional failure");
    expect(await calls(workspace.cwd)).toEqual(["inspect", "fail:prepare"]);

    const state = JSON.parse(
      await readFile(
        workflowStatePath(workspace.stateDir, "failing", "run-failed"),
        "utf8",
      ),
    ) as { status: string; failedStep: string };

    expect(state.status).toBe("failed");
    expect(state.failedStep).toBe("prepare");
  });
});

describe("workflow state", () => {
  test("stores state outside the project working directory", async () => {
    expect(
      defaultStateRoot({
        platform: "win32",
        env: { LOCALAPPDATA: join("C:", "Users", "tester", "AppData", "Local") },
      }),
    ).toBe(
      join("C:", "Users", "tester", "AppData", "Local", "decli", "workflows"),
    );

    expect(
      defaultStateRoot({
        platform: "linux",
        env: { XDG_DATA_HOME: join("/", "data") },
      }),
    ).toBe(join("/", "data", "decli", "workflows"));

    const workspace = await makeWorkspace();
    const result = await runWorkflow({
      workflowPath: join(fixtures, "three-steps.json"),
      runId: "run-location",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.exitCode).toBe(0);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "prepare", "verify"]);
    expect(await stat(join(workspace.cwd, "three", "run-location.json")).catch(() => undefined)).toBeUndefined();
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "three", "run-location"))).isFile(),
    ).toBe(true);
  });

  test("resumes after step two and does not rerun completed steps", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const statePath = await installStateFixture(
      "interrupted-state.json",
      workspace.stateDir,
      "three",
      "run-resume",
    );

    const resumed = await resumeWorkflow({
      workflowPath,
      runId: "run-resume",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(resumed.status).toBe("completed");
    expect(resumed.exitCode).toBe(0);
    expect(resumed.steps.map((step) => step.id)).toEqual([
      "inspect",
      "prepare",
      "verify",
    ]);
    expect(await calls(workspace.cwd)).toEqual(["verify"]);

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

    const repeated = await resumeWorkflow({
      workflowPath,
      runId: "run-resume",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(repeated.status).toBe("invalid");
    expect(repeated.exitCode).toBe(2);
    expect(repeated.error).toContain(
      'workflow "three" run "run-resume" is already completed',
    );
    expect(repeated.error).toContain(statePath);
  });

  test("resumes the newest running run by default", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const older = await writeState(
      workflowPath,
      workspace.stateDir,
      "run-older",
      ["inspect"],
    );
    const newer = await writeState(
      workflowPath,
      workspace.stateDir,
      "run-newer",
      ["inspect", "prepare"],
    );
    const finished = await writeState(
      workflowPath,
      workspace.stateDir,
      "run-finished",
      ["inspect", "prepare", "verify"],
      { status: "completed" },
    );

    await setUpdatedAt(older, "2020-01-01T00:00:00.000Z");
    await setUpdatedAt(newer, "2026-01-01T00:00:00.000Z");
    await setUpdatedAt(finished, "2030-01-01T00:00:00.000Z");

    const resumed = await resumeWorkflow({
      workflowPath,
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(resumed.runId).toBe("run-newer");
    expect(resumed.status).toBe("completed");
    expect(await calls(workspace.cwd)).toEqual(["verify"]);

    expect(
      (JSON.parse(await readFile(older, "utf8")) as { status: string }).status,
    ).toBe("running");
    expect(
      (JSON.parse(await readFile(newer, "utf8")) as { status: string }).status,
    ).toBe("completed");
  });

  test("refuses a failed run and a run with a failed step", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const failedPath = await writeState(
      workflowPath,
      workspace.stateDir,
      "run-failed-resume",
      ["inspect"],
      { status: "failed", failedStep: "prepare" },
    );

    const failed = await resumeWorkflow({
      workflowPath,
      runId: "run-failed-resume",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(failed.status).toBe("invalid");
    expect(failed.exitCode).toBe(2);
    expect(failed.error).toContain(
      'workflow "three" run "run-failed-resume" is already failed',
    );
    expect(failed.error).toContain(failedPath);

    const stuckPath = await writeState(
      workflowPath,
      workspace.stateDir,
      "run-stuck",
      ["inspect"],
      { failedSteps: ["prepare"] },
    );

    const stuck = await resumeWorkflow({
      workflowPath,
      runId: "run-stuck",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(stuck.status).toBe("invalid");
    expect(stuck.exitCode).toBe(2);
    expect(stuck.error).toContain(
      'workflow "three" run "run-stuck" contains a failed step',
    );
    expect(stuck.error).toContain(stuckPath);
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("does not mix state between two runs and two workflows", async () => {
    const workspace = await makeWorkspace();
    const runA = join(workspace.root, "a");
    const runB = join(workspace.root, "b");
    await mkdir(runA, { recursive: true });
    await mkdir(runB, { recursive: true });

    const first = await runWorkflow({
      workflowPath: join(fixtures, "three-steps.json"),
      runId: "run-a",
      cwd: runA,
      stateDir: workspace.stateDir,
    });
    const second = await runWorkflow({
      workflowPath: join(fixtures, "three-steps.json"),
      runId: "run-b",
      cwd: runB,
      stateDir: workspace.stateDir,
    });

    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(first.runId).not.toBe(second.runId);
    expect(first.steps).toHaveLength(3);
    expect(second.steps).toHaveLength(3);

    const secondPath = workflowStatePath(workspace.stateDir, "three", "run-b");
    const secondState = JSON.parse(await readFile(secondPath, "utf8")) as { runId: string };
    expect(secondState.runId).toBe("run-b");

    const otherPath = join(workspace.root, "other.json");
    await writeFile(
      otherPath,
      JSON.stringify({
        specVersion: 1,
        name: "other",
        config: join(fixtures, "cli.ts"),
        steps: [
          { id: "inspect", command: "record", args: { label: "other-inspect" } },
        ],
      }),
      "utf8",
    );

    const other = await runWorkflow({
      workflowPath: otherPath,
      runId: "run-a",
      cwd: runA,
      stateDir: workspace.stateDir,
    });

    expect(other.exitCode).toBe(0);
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "other", "run-a"))).isFile(),
    ).toBe(true);
    expect(
      (await stat(workflowStatePath(workspace.stateDir, "three", "run-a"))).isFile(),
    ).toBe(true);
  });

  test("fails explicitly on corrupt state without starting over", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const statePath = await installStateFixture(
      "corrupt-state.json",
      workspace.stateDir,
      "three",
      "run-corrupt",
    );
    const corrupt = await readFile(statePath, "utf8");

    const result = await resumeWorkflow({
      workflowPath,
      runId: "run-corrupt",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain("corrupt workflow state");
    expect(result.error).toContain("run-corrupt");
    expect(result.error).toContain(statePath);
    expect(await readFile(statePath, "utf8")).toBe(corrupt);
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("fails explicitly on an incompatible state version", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const statePath = await installStateFixture(
      "newer-state.json",
      workspace.stateDir,
      "three",
      "run-version",
    );

    const result = await resumeWorkflow({
      workflowPath,
      runId: "run-version",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain("unsupported state version 2");
    expect(result.error).toContain(statePath);
    expect(await calls(workspace.cwd)).toEqual([]);
    expect((JSON.parse(await readFile(statePath, "utf8")) as { stateVersion: number }).stateVersion).toBe(2);
  });

  test("refuses resume when the workflow document changed", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const statePath = await installStateFixture(
      "stale-workflow.json",
      workspace.stateDir,
      "three",
      "run-stale",
    );
    const before = await readFile(statePath, "utf8");

    const result = await resumeWorkflow({
      workflowPath,
      runId: "run-stale",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error).toContain(
      'workflow "three" changed since run "run-stale" started',
    );
    expect(result.error).toContain(statePath);
    expect(await readFile(statePath, "utf8")).toBe(before);
    expect(await calls(workspace.cwd)).toEqual([]);
  });
});

describe("workflow capture and atomic writes", () => {
  test("caps a captured stream at 1 MiB and marks it truncated", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "cap.json");
    const size = 1024 * 1024 + 512;

    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "cap",
        config: join(fixtures, "cli.ts"),
        steps: [{ id: "spew", command: "spew", args: { size } }],
      }),
      "utf8",
    );

    const result = await runWorkflow({
      workflowPath,
      runId: "run-cap",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(result.status).toBe("completed");
    const step = result.steps[0]!;
    expect(step.truncated).toBe(true);
    expect(step.stderr.startsWith("info: xxx")).toBe(true);
    expect(Buffer.byteLength(step.stderr)).toBeLessThanOrEqual(1024 * 1024);

    const state = JSON.parse(
      await readFile(
        workflowStatePath(workspace.stateDir, "cap", "run-cap"),
        "utf8",
      ),
    ) as { steps: Array<{ truncated: boolean; stderr: string }> };

    expect(state.steps[0]?.truncated).toBe(true);
    expect(Buffer.byteLength(state.steps[0]?.stderr ?? "")).toBeLessThanOrEqual(
      1024 * 1024,
    );
  });

  test("keeps the previous state when a write fails", async () => {
    const workspace = await makeWorkspace();
    const path = workflowStatePath(workspace.stateDir, "three", "run-atomic");
    const now = new Date().toISOString();
    const good: WorkflowState = {
      stateVersion: 1,
      runId: "run-atomic",
      workflowId: "three",
      workflowDigest: "sha256:atomic",
      status: "running",
      startedAt: now,
      updatedAt: now,
      steps: [],
    };

    await writeStateFile(path, good);

    const broken = { ...good } as unknown as Record<string, unknown>;
    broken.self = broken;

    await expect(
      writeStateFile(path, broken as unknown as WorkflowState),
    ).rejects.toThrow("cannot write workflow state");

    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(good);
    expect(
      (await readdir(dirname(path))).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  }, 15000);

  test("ignores a partial temporary file from an interrupted write", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(fixtures, "three-steps.json");
    const statePath = await writeState(
      workflowPath,
      workspace.stateDir,
      "run-interrupted-write",
      ["inspect", "prepare"],
    );

    await writeFile(
      `${statePath}.deadbeef.tmp`,
      '{"stateVersion":1,"runId":"run-inter',
      "utf8",
    );

    const resumed = await resumeWorkflow({
      workflowPath,
      runId: "run-interrupted-write",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
    });

    expect(resumed.status).toBe("completed");
    expect(await calls(workspace.cwd)).toEqual(["verify"]);
    expect(
      (JSON.parse(await readFile(statePath, "utf8")) as { status: string }).status,
    ).toBe("completed");
  });
});
