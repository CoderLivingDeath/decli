import { afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TestAdapter,
  runAdaptiveWorkflow,
} from "../../packages/generation/src/index";
import {
  calls,
  cleanup,
  generation,
  makeWorkspace,
  proposal,
  readState,
  stop,
} from "./helpers";

afterEach(cleanup);

async function twoStepWorkflow(root: string): Promise<string> {
  const path = join(root, "two-steps.json");
  await writeFile(
    path,
    JSON.stringify({
      specVersion: 1,
      name: "generation",
      config: "./cli.ts",
      steps: [
        { id: "inspect", command: "record", args: { label: "inspect" } },
        { id: "prepare", command: "record", args: { label: "prepare" } },
      ],
      generation: generation(),
    }),
    "utf8",
  );
  return path;
}

describe("generation failure isolation", () => {
  test("keeps completed steps when the generator is unavailable", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = await twoStepWorkflow(workspace.root);
    await writeFile(
      join(workspace.root, "cli.ts"),
      await Bun.file(workspace.configPath).text(),
      "utf8",
    );
    const adapter = new TestAdapter([
      () => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:9");
      },
    ]);

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-unavailable",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error?.kind).toBe("adapter-unavailable");
    expect(result.error?.message).toContain('adapter "test"');
    expect(result.error?.message).toContain("ECONNREFUSED");
    expect(result.failedStep).toBeUndefined();
    expect(result.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
    expect(result.generatedStepIds).toEqual([]);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "prepare"]);

    const state = await readState(workspace, "run-unavailable");
    expect(state.status).toBe("failed");
    expect(state.failedStep).toBeUndefined();
    expect(state.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
    expect(state.steps.every((step) => step.status === "completed")).toBe(true);
  });

  test("keeps completed steps when the response is malformed", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = await twoStepWorkflow(workspace.root);
    await writeFile(
      join(workspace.root, "cli.ts"),
      await Bun.file(workspace.configPath).text(),
      "utf8",
    );
    const adapter = new TestAdapter([{ protocolVersion: 1, decision: "step" }]);

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-malformed",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error?.kind).toBe("malformed-response");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "prepare"]);

    const state = await readState(workspace, "run-malformed");
    expect(state.status).toBe("failed");
    expect(state.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
  });

  test("records a failed generated step and does not request another", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([
      proposal({ id: "verify", command: "fail", args: { label: "verify" }, options: undefined }),
      stop(),
    ]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-failed-step",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.failedStep).toBe("verify");
    expect(result.error).toBeUndefined();
    expect(result.generatedStepIds).toEqual(["verify"]);
    expect(result.steps.map((step) => [step.id, step.status])).toEqual([
      ["inspect", "completed"],
      ["verify", "failed"],
    ]);
    expect(adapter.calls).toHaveLength(1);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "fail:verify"]);

    const state = await readState(workspace, "run-failed-step");
    expect(state.status).toBe("failed");
    expect(state.failedStep).toBe("verify");
    expect(state.steps.map((step) => step.id)).toEqual(["inspect", "verify"]);
    expect(state.steps[0]?.status).toBe("completed");
  });

  test("a declared failure stops the run before the first request", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "declared-failure.json");
    await writeFile(
      join(workspace.root, "cli.ts"),
      await Bun.file(workspace.configPath).text(),
      "utf8",
    );
    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "generation",
        config: "./cli.ts",
        steps: [
          { id: "inspect", command: "record", args: { label: "inspect" } },
          { id: "prepare", command: "fail", args: { label: "prepare" } },
          { id: "verify", command: "record", args: { label: "verify" } },
        ],
        generation: generation(),
      }),
      "utf8",
    );
    const adapter = new TestAdapter([stop()]);

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-declared-failure",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.failedStep).toBe("prepare");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect", "prepare"]);
    expect(adapter.calls).toHaveLength(0);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "fail:prepare"]);
  });
});
