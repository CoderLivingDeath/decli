import { afterEach, describe, expect, test } from "bun:test";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MAX_REQUEST_BYTES,
  TestAdapter,
  buildNextStepRequest,
  parseGenerationResponse,
  runAdaptiveWorkflow,
  type NextStepRequest,
} from "../../packages/generation/src/index";
import type { StepResult, WorkflowPlan } from "../../packages/workflow/src/index";
import type { CliConfig } from "../../packages/schema/src/index";
import {
  calls,
  cleanup,
  fixtures,
  generation,
  makeWorkspace,
  proposal,
  readState,
  stop,
} from "./helpers";

afterEach(cleanup);

function requestKeys(request: NextStepRequest): string[] {
  return Object.keys(request).sort();
}

describe("next-step request", () => {
  test("sends only the documented fields and accepts a structured proposal", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([proposal(), stop("all checks passed")]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-next-step",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      env: { DECLI_TOKEN: "registry-secret", DECLI_SIGNING_KEY: "signing-secret" },
      adapter,
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.stopReason).toBe("stop");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect", "verify"]);
    expect(result.generatedStepIds).toEqual(["verify"]);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "check:artifact:strict"]);

    const first = adapter.calls[0]!;
    expect(requestKeys(first)).toEqual([
      "commands",
      "history",
      "lastResult",
      "limits",
      "protocolVersion",
      "remainingSteps",
      "runId",
      "workflow",
    ]);
    expect(first.protocolVersion).toBe(1);
    expect(first.runId).toBe("run-next-step");
    expect(first.workflow).toMatchObject({
      name: "generation",
      steps: [{ id: "inspect", command: "record", source: "declared" }],
    });
    expect(first.workflow.digest.startsWith("sha256:")).toBe(true);
    expect(first.commands.map((command) => command.path)).toEqual([
      "record",
      "check",
      "spew",
      "fail",
    ]);
    expect(first.commands.find((command) => command.path === "check")).toEqual({
      path: "check",
      args: [{ name: "target", required: true }],
      options: [{ name: "strict", type: "boolean" }],
    });
    expect(first.history).toHaveLength(1);
    expect(first.history[0]).toMatchObject({
      id: "inspect",
      source: "declared",
      status: "completed",
      exitCode: 0,
    });
    expect(first.lastResult).toEqual(first.history[0]!);
    expect(first.remainingSteps).toBe(8);
    expect(first.limits).toEqual({ maxOutputBytes: 16384 });

    expect(adapter.calls[1]!.history.map((entry) => [entry.id, entry.source])).toEqual([
      ["inspect", "declared"],
      ["verify", "generated"],
    ]);
    expect(adapter.calls[1]!.remainingSteps).toBe(7);

    const serialized = JSON.stringify(adapter.calls);
    for (const secret of [
      "registry-secret",
      "signing-secret",
      "DECLI_TOKEN",
      "DECLI_SIGNING_KEY",
      workspace.cwd,
      fixtures,
    ]) {
      expect(serialized).not.toContain(secret);
    }

    const state = await readState(workspace, "run-next-step");
    expect(state.status).toBe("completed");
    expect(state.steps.map((step) => step.id)).toEqual(["inspect", "verify"]);
  });

  test("stops without executing anything when the generator decides to stop", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([stop("nothing else to do")]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-stop",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.stopReason).toBe("stop");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect"]);
    expect(result.generatedStepIds).toEqual([]);
    expect(adapter.calls).toHaveLength(1);
    expect(await calls(workspace.cwd)).toEqual(["inspect"]);
  });

  test("caps each stream in the request at 16 KiB and marks it truncated", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "spew.json");
    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "generation",
        config: workspace.configPath,
        steps: [{ id: "spew", command: "spew", args: { size: 20000 } }],
        generation: generation(),
      }),
      "utf8",
    );
    const adapter = new TestAdapter([stop()]);

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-cap",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.exitCode).toBe(0);
    const entry = adapter.calls[0]!.history[0]!;
    expect(entry.truncated).toBe(true);
    expect(Buffer.byteLength(entry.stderr, "utf8")).toBeLessThanOrEqual(16384);
    expect(adapter.calls[0]!.limits.maxOutputBytes).toBe(16384);
  });

  test("truncates oldest outputs to keep the request under 1 MiB", () => {
    const now = new Date().toISOString();
    const results: StepResult[] = Array.from({ length: 70 }, (_, index) => ({
      id: `step-${index}`,
      status: "completed",
      exitCode: 0,
      stdout: "x".repeat(16384),
      stderr: "",
      truncated: false,
      startedAt: now,
      finishedAt: now,
      durationMs: 1,
    }));
    const definition = {
      specVersion: 1 as const,
      name: "generation",
      config: "./cli.ts",
      steps: results.map((result) => ({ id: result.id, command: "record" })),
    };
    const plan = {
      workflowPath: "workflow.json",
      directory: ".",
      definition,
      configs: new Map(),
      commands: new Map(),
      digest: "sha256:test",
    } as WorkflowPlan;
    const config = {
      specVersion: 1,
      name: "generation",
      commands: {},
    } as CliConfig;

    const request = buildNextStepRequest({
      runId: "run-budget",
      plan,
      config,
      results,
      sources: new Map(),
      remainingSteps: 1,
    });

    expect(Buffer.byteLength(JSON.stringify(request), "utf8")).toBeLessThanOrEqual(
      MAX_REQUEST_BYTES,
    );
    expect(request.history[0]!.stdout).toBe("");
    expect(request.history[0]!.truncated).toBe(true);
    expect(request.lastResult.id).toBe("step-69");
    expect(request.lastResult.stdout).toHaveLength(16384);
  });

  test("completes at maxSteps without another request", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "limited.json");
    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "generation",
        config: join(fixtures, "cli.ts"),
        steps: [
          { id: "inspect", command: "record", args: { label: "inspect" } },
        ],
        generation: generation({ maxSteps: 1 }),
      }),
      "utf8",
    );
    const adapter = new TestAdapter([proposal()]);

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-limit",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.stopReason).toBe("max-steps");
    expect(result.generatedStepIds).toEqual(["verify"]);
    expect(adapter.calls).toHaveLength(1);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "check:artifact:strict"]);
  });
});

describe("proposal validation", () => {
  const rejected: Array<{
    readonly name: string;
    readonly response: ReturnType<typeof proposal>;
    readonly message: string;
  }> = [
    {
      name: "unknown command",
      response: proposal({ command: "deploy" }),
      message: 'unknown command "deploy"',
    },
    {
      name: "duplicate id",
      response: proposal({ id: "inspect", command: "record", args: { label: "again" } }),
      message: 'duplicate step id "inspect"',
    },
    {
      name: "unknown dependency",
      response: proposal({ dependsOn: ["missing"] }),
      message: 'depends on unknown step "missing"',
    },
    {
      name: "unknown argument",
      response: proposal({ args: { target: "artifact", extra: true } }),
      message: 'unknown argument "extra"',
    },
    {
      name: "forward reference",
      response: proposal({ args: { target: "${steps.later.stdout}" } }),
      message: 'references unknown step "later"',
    },
    {
      name: "non-kebab id",
      response: proposal({ id: "Verify_Signature" }),
      message: "must be kebab-case",
    },
  ];

  for (const scenario of rejected) {
    test(`rejects a proposal with ${scenario.name} before executing it`, async () => {
      const workspace = await makeWorkspace();
      const adapter = new TestAdapter([scenario.response, stop()]);

      const result = await runAdaptiveWorkflow({
        workflowPath: workspace.workflowPath,
        runId: `run-${scenario.name.replaceAll(" ", "-")}`,
        cwd: workspace.cwd,
        stateDir: workspace.stateDir,
        adapter,
      });

      expect(result.status).toBe("failed");
      expect(result.exitCode).toBe(1);
      expect(result.error?.kind).toBe("invalid-proposal");
      expect(result.error?.message).toContain(scenario.message);
      expect(result.steps.map((step) => step.id)).toEqual(["inspect"]);
      expect(result.generatedStepIds).toEqual([]);
      expect(adapter.calls).toHaveLength(1);
      expect(await calls(workspace.cwd)).toEqual(["inspect"]);

      const state = await readState(
        workspace,
        `run-${scenario.name.replaceAll(" ", "-")}`,
      );
      expect(state.status).toBe("failed");
      expect(state.failedStep).toBeUndefined();
      expect(state.steps.map((step) => step.id)).toEqual(["inspect"]);
    });
  }

  test("rejects a proposal when the pinned config changed during the run", async () => {
    const workspace = await makeWorkspace();
    const configPath = join(workspace.root, "cli.ts");
    const workflowPath = join(workspace.root, "workflow.json");

    await writeFile(configPath, await readFile(join(fixtures, "cli.ts")), "utf8");
    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "generation",
        config: "./cli.ts",
        steps: [
          { id: "inspect", command: "record", args: { label: "inspect" } },
        ],
        generation: generation(),
      }),
      "utf8",
    );

    const adapter = new TestAdapter([
      async () => {
        await appendFile(configPath, "\n// changed during the run\n", "utf8");
        return proposal();
      },
    ]);

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-revision",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error?.kind).toBe("revision-mismatch");
    expect(result.error?.message).toContain("config changed");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect"]);
    expect(await calls(workspace.cwd)).toEqual(["inspect"]);

    const state = await readState(workspace, "run-revision");
    expect(state.status).toBe("failed");
    expect(state.failedStep).toBeUndefined();
    expect(state.steps.map((step) => step.id)).toEqual(["inspect"]);
  });

  test("accepts a proposal that references a completed result", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([
      proposal({
        args: { target: "${steps.inspect.stderr}" },
        options: { strict: false },
        dependsOn: ["inspect"],
      }),
      stop(),
    ]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-reference",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("completed");
    expect(await calls(workspace.cwd)).toEqual([
      "inspect",
      "check:info: recorded inspect",
    ]);
  });
});

describe("response parser", () => {
  const invalid: Array<[string, unknown]> = [
    ["free-form prose", "run the tests next"],
    ["missing protocol version", { decision: "stop" }],
    ["unknown protocol version", { protocolVersion: 2, decision: "stop" }],
    ["unknown decision", { protocolVersion: 1, decision: "continue" }],
    [
      "claimed status",
      {
        protocolVersion: 1,
        decision: "step",
        step: {
          id: "verify",
          command: "check",
          rationale: "because",
          status: "completed",
        },
      },
    ],
    [
      "revision selector",
      {
        protocolVersion: 1,
        decision: "step",
        step: {
          id: "verify",
          command: "check",
          rationale: "because",
          digest: "sha256:other",
        },
      },
    ],
    [
      "missing rationale",
      { protocolVersion: 1, decision: "step", step: { id: "verify", command: "check" } },
    ],
  ];

  for (const [name, value] of invalid) {
    test(`rejects ${name}`, () => {
      expect(() => parseGenerationResponse(value)).toThrow();
    });
  }

  test("returns typed stop and step decisions", () => {
    expect(parseGenerationResponse(stop("done"))).toEqual({
      protocolVersion: 1,
      decision: "stop",
      reason: "done",
    });
    expect(parseGenerationResponse(proposal())).toEqual(proposal());
  });
});
