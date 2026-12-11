import { afterEach, describe, expect, test } from "bun:test";
import {
  TestAdapter,
  runAdaptiveWorkflow,
  type GenerationAdapter,
  type GenerationRequest,
} from "../../packages/generation/src/index";
import { calls, cleanup, makeWorkspace, proposal, readState, stop } from "./helpers";

afterEach(cleanup);

describe("generation adapter contract", () => {
  test("the test adapter is deterministic and has no execution or state API", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([proposal(), stop()], { id: "local-test" });

    expect(adapter.id).toBe("local-test");
    expect((adapter as unknown as Record<string, unknown>).execute).toBeUndefined();
    expect((adapter as unknown as Record<string, unknown>).writeState).toBeUndefined();
    expect((adapter as unknown as Record<string, unknown>).readFile).toBeUndefined();

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-contract",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("completed");
    expect(adapter.calls).toHaveLength(2);
    expect(adapter.calls.map((request) => request.protocolVersion)).toEqual([1, 1]);
    expect(await calls(workspace.cwd)).toEqual(["inspect", "check:artifact:strict"]);
  });

  test("freezes the request and refuses adapter mutation", async () => {
    const workspace = await makeWorkspace();
    let frozen = false;
    let mutationError: unknown;

    const adapter = new TestAdapter([
      (request: GenerationRequest) => {
        frozen = Object.isFrozen(request);
        try {
          (request as { runId: string }).runId = "tampered";
        } catch (error) {
          mutationError = error;
        }
        return stop();
      },
    ]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-frozen",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.exitCode).toBe(0);
    expect(frozen).toBe(true);
    expect(mutationError).toBeInstanceOf(TypeError);
  });

  test("rejects prose output as an invalid response", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter(["I think you should run the tests"]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-prose",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error?.kind).toBe("malformed-response");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect"]);
    expect(await calls(workspace.cwd)).toEqual(["inspect"]);
  });

  test("excludes registry tokens and signing keys from the adapter input", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([stop()]);
    const secrets = {
      DECLI_TOKEN: "registry-token-sentinel",
      DECLI_ADMIN_TOKEN: "admin-token-sentinel",
      DECLI_SIGNING_KEY: "signing-key-sentinel",
      DECLI_PRIVATE_KEY: "private-key-sentinel",
    };

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-secrets",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      env: secrets,
      adapter,
    });

    expect(result.exitCode).toBe(0);
    const serialized = JSON.stringify(adapter.calls);
    for (const value of Object.values(secrets)) {
      expect(serialized).not.toContain(value);
    }
    for (const name of Object.keys(secrets)) {
      expect(serialized).not.toContain(name);
    }
    expect(adapter.calls[0]!.lastResult.stdout).not.toContain("sentinel");

    const state = JSON.stringify(await readState(workspace, "run-secrets"));
    const report = JSON.stringify(result);
    for (const value of Object.values(secrets)) {
      expect(state).not.toContain(value);
      expect(report).not.toContain(value);
    }
  });

  test("accepts another provider implementation with the same semantics", async () => {
    const first = await makeWorkspace();
    const second = await makeWorkspace();
    const testAdapter = new TestAdapter([proposal(), stop()]);
    const seen: GenerationRequest[] = [];

    const otherAdapter: GenerationAdapter = {
      id: "other-provider",
      async propose(request) {
        seen.push(request);
        return seen.length === 1 ? proposal() : stop();
      },
    };

    const runOne = await runAdaptiveWorkflow({
      workflowPath: first.workflowPath,
      runId: "run-swap",
      cwd: first.cwd,
      stateDir: first.stateDir,
      adapter: testAdapter,
    });
    const runTwo = await runAdaptiveWorkflow({
      workflowPath: second.workflowPath,
      runId: "run-swap",
      cwd: second.cwd,
      stateDir: second.stateDir,
      adapter: otherAdapter,
    });

    expect(runTwo.status).toBe(runOne.status);
    expect(runTwo.exitCode).toBe(runOne.exitCode);
    expect(runTwo.steps.map((step) => step.id)).toEqual(
      runOne.steps.map((step) => step.id),
    );
    expect(runTwo.generatedStepIds).toEqual(runOne.generatedStepIds);
    expect(runTwo.stopReason).toBe(runOne.stopReason);
    expect(await calls(second.cwd)).toEqual(await calls(first.cwd));
    const other = seen[0]!;
    const test = testAdapter.calls[0]!;
    const normalize = (request: GenerationRequest) => ({
      ...request,
      history: request.history.map(({ durationMs: _duration, ...entry }) => entry),
      lastResult: {
        ...request.lastResult,
        durationMs: undefined,
      },
    });
    expect(normalize(other)).toEqual(normalize(test));
  });

  test("reports an exhausted test adapter as unavailable", async () => {
    const workspace = await makeWorkspace();
    const adapter = new TestAdapter([]);

    const result = await runAdaptiveWorkflow({
      workflowPath: workspace.workflowPath,
      runId: "run-exhausted",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error?.kind).toBe("adapter-unavailable");
    expect(result.steps.map((step) => step.id)).toEqual(["inspect"]);
    expect(await calls(workspace.cwd)).toEqual(["inspect"]);
  });
});
