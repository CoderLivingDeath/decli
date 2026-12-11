import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TestAdapter,
  runAdaptiveWorkflow,
  type AdaptiveWorkflowResult,
  type GenerationRequest,
} from "../../packages/generation/src/index";
import {
  defaultStateRoot,
  workflowStatePath,
} from "../../packages/workflow/src/index";
import { stop } from "./helpers";

const root = fileURLToPath(new URL("../..", import.meta.url));
const fixtures = join(root, "tests", "fixtures", "generation");
const dirs: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.stop(true);
  }
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Workspace {
  readonly root: string;
  readonly work: string;
  readonly stateDir: string;
  readonly env: Record<string, string | undefined>;
}

async function makeWorkspace(): Promise<Workspace> {
  const base = await mkdtemp(join(tmpdir(), "decli-generation-cli-"));
  dirs.push(base);
  const work = join(base, "work");
  await mkdir(work, { recursive: true });
  const env = { ...process.env, LOCALAPPDATA: base, XDG_DATA_HOME: base, HOME: base };

  return { root: base, work, stateDir: defaultStateRoot({ env }), env };
}

interface Stub {
  readonly url: string;
  readonly requests: GenerationRequest[];
}

function startStub(
  handler: (request: GenerationRequest, call: number) => Response | Promise<Response>,
): Stub {
  const requests: GenerationRequest[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      let body: unknown;
      try {
        body = JSON.parse(await request.text());
      } catch {
        body = undefined;
      }
      requests.push(body as GenerationRequest);
      return handler(body as GenerationRequest, requests.length);
    },
  });
  servers.push(server);

  return { url: `http://127.0.0.1:${server.port}/next-step`, requests };
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const proposal = (id: string, command: string, args: Record<string, unknown>, options?: Record<string, unknown>) => ({
  protocolVersion: 1,
  decision: "step",
  step: { id, command, args, ...(options === undefined ? {} : { options }), rationale: "previous result requires a check" },
});

async function writeAdaptive(
  workspace: Workspace,
  name: string,
  steps: readonly Record<string, unknown>[],
  generation: Record<string, unknown>,
): Promise<string> {
  const path = join(workspace.root, name);
  await writeFile(
    path,
    JSON.stringify({
      specVersion: 1,
      name: "generation",
      config: join(fixtures, "cli.ts"),
      steps,
      generation,
    }),
    "utf8",
  );
  return path;
}

function adaptiveGeneration(endpoint: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    adapter: "http",
    endpoint,
    tokenEnv: "DECLI_GENERATION_TOKEN",
    timeoutMs: 30000,
    maxSteps: 8,
    ...overrides,
  };
}

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(workspace: Workspace, ...args: string[]): Promise<CliResult> {
  const proc = Bun.spawn({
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
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { code, stdout, stderr };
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

async function state(workspace: Workspace, runId: string): Promise<{
  status: string;
  failedStep?: string;
  workflowDigest: string;
  steps: Array<{ id: string; status: string; stdout: string; stderr: string }>;
}> {
  return JSON.parse(
    await readFile(workflowStatePath(workspace.stateDir, "generation", runId), "utf8"),
  ) as {
    status: string;
    failedStep?: string;
    workflowDigest: string;
    steps: Array<{ id: string; status: string; stdout: string; stderr: string }>;
  };
}

function runIdOf(stdout: string): string {
  const match = stdout.match(/workflow generation run (\S+) (?:completed|failed)/);
  expect(typeof match?.[1]).toBe("string");
  return match![1]!;
}

describe("decli workflow run adaptive document", () => {
  test("executes a proposed step built from the previous result and completes on stop", async () => {
    const workspace = await makeWorkspace();
    const stub = startStub((request, call) =>
      call === 1
        ? json(proposal("verify", "check", { target: request.lastResult.stderr }))
        : json({ protocolVersion: 1, decision: "stop", reason: "all checks passed" }),
    );
    const workflowPath = await writeAdaptive(
      workspace,
      "adaptive.json",
      [{ id: "inspect", command: "record", args: { label: "inspect" } }],
      adaptiveGeneration(stub.url),
    );

    const result = await runCli(workspace, "workflow", "run", workflowPath);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("step inspect declared completed (exit 0)");
    expect(result.stdout).toContain("step verify generated completed (exit 0)");
    expect(result.stdout).toMatch(/workflow generation run \S+ completed \(stop\)/);
    expect(await calls(workspace)).toEqual([
      "inspect",
      "check:info: recorded inspect",
    ]);
    expect(stub.requests).toHaveLength(2);
    expect(stub.requests[0]!.lastResult.id).toBe("inspect");
    expect(stub.requests[1]!.history.map((entry) => [entry.id, entry.source])).toEqual([
      ["inspect", "declared"],
      ["verify", "generated"],
    ]);

    const runId = runIdOf(result.stdout);
    const saved = await state(workspace, runId);
    expect(saved.status).toBe("completed");
    expect(saved.steps.map((step) => step.id)).toEqual(["inspect", "verify"]);
    expect(result.stdout).not.toContain("token-sentinel");
    expect(result.stderr).not.toContain("token-sentinel");
    expect(JSON.stringify(stub.requests)).not.toContain("token-sentinel");
  });

  test("sends the generation token only in the authorization header", async () => {
    const workspace = await makeWorkspace();
    const seen: { authorization: string | null } = { authorization: null };
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        seen.authorization = request.headers.get("authorization");
        await request.text();
        return json({ protocolVersion: 1, decision: "stop" });
      },
    });
    servers.push(server);
    const workflowPath = await writeAdaptive(
      workspace,
      "token.json",
      [{ id: "inspect", command: "record", args: { label: "inspect" } }],
      adaptiveGeneration(`http://127.0.0.1:${server.port}/next-step`),
    );
    const env = { ...workspace.env, DECLI_GENERATION_TOKEN: "token-sentinel" };

    const result = await runCli({ ...workspace, env }, "workflow", "run", workflowPath);

    expect(result.code).toBe(0);
    expect(seen.authorization).toBe("Bearer token-sentinel");
    expect(result.stdout).not.toContain("token-sentinel");
    expect(result.stderr).not.toContain("token-sentinel");
    const saved = await readFile(
      workflowStatePath(workspace.stateDir, "generation", runIdOf(result.stdout)),
      "utf8",
    );
    expect(saved).not.toContain("token-sentinel");
  });

  test("rejects an unknown proposed command before execution", async () => {
    const workspace = await makeWorkspace();
    const stub = startStub(() => json(proposal("deploy", "deploy", { target: "x" })));
    const workflowPath = await writeAdaptive(
      workspace,
      "unknown.json",
      [{ id: "inspect", command: "record", args: { label: "inspect" } }],
      adaptiveGeneration(stub.url),
    );

    const result = await runCli(workspace, "workflow", "run", workflowPath);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("step inspect declared completed (exit 0)");
    expect(result.stdout).not.toContain("step deploy");
    expect(result.stderr).toContain("generation failed (invalid-proposal)");
    expect(result.stderr).toContain('unknown command "deploy"');
    expect(await calls(workspace)).toEqual(["inspect"]);

    const saved = await state(workspace, runIdOf(result.stdout));
    expect(saved.status).toBe("failed");
    expect(saved.failedStep).toBeUndefined();
    expect(saved.steps.map((step) => step.id)).toEqual(["inspect"]);
  });

  test("rejects a config changed during the run before executing the proposal", async () => {
    const workspace = await makeWorkspace();
    const configPath = join(workspace.root, "cli.ts");
    await writeFile(configPath, await readFile(join(fixtures, "cli.ts"), "utf8"), "utf8");
    const stub = startStub(async () => {
      await writeFile(configPath, `${await readFile(configPath, "utf8")}\n// changed\n`, "utf8");
      return json(proposal("verify", "check", { target: "artifact" }));
    });
    const path = join(workspace.root, "changed.json");
    await writeFile(
      path,
      JSON.stringify({
        specVersion: 1,
        name: "generation",
        config: "./cli.ts",
        steps: [{ id: "inspect", command: "record", args: { label: "inspect" } }],
        generation: adaptiveGeneration(stub.url),
      }),
      "utf8",
    );

    const result = await runCli(workspace, "workflow", "run", path);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("generation failed (revision-mismatch)");
    expect(result.stderr).toContain("config changed");
    expect(await calls(workspace)).toEqual(["inspect"]);
  });

  test("refuses to resume an adaptive document with exit 2", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = await writeAdaptive(
      workspace,
      "resume.json",
      [{ id: "inspect", command: "record", args: { label: "inspect" } }],
      adaptiveGeneration("https://generator.example/v1/next-step"),
    );

    const result = await runCli(workspace, "workflow", "resume", workflowPath);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("cannot be resumed");
    expect(result.stdout).toBe("");
    expect(await calls(workspace)).toEqual([]);
  });

  test("rejects an invalid adaptive document with exit 2 and no handler call", async () => {
    const workspace = await makeWorkspace();

    const result = await runCli(
      workspace,
      "workflow",
      "run",
      join(fixtures, "invalid", "bad-max-steps.json"),
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("workflow.generation.maxSteps");
    expect(result.stdout).toBe("");
    expect(await calls(workspace)).toEqual([]);
  });
});

describe("adaptive generation criteria", () => {
  const twoSteps = [
    { id: "inspect", command: "record", args: { label: "inspect" } },
    { id: "prepare", command: "record", args: { label: "prepare" } },
  ];

  const failures: Array<{
    readonly name: string;
    readonly handler: () => Response | Promise<Response>;
    readonly expected: string;
    readonly generation?: Record<string, unknown>;
  }> = [
    {
      name: "500",
      handler: () => json({ error: "down" }, 500),
      expected: "status 500",
    },
    {
      name: "timeout",
      handler: async () => {
        await Bun.sleep(1500);
        return json({ protocolVersion: 1, decision: "stop" });
      },
      expected: "timed out",
      generation: { timeoutMs: 1000 },
    },
    {
      name: "malformed JSON",
      handler: () =>
        new Response("{not json", { headers: { "content-type": "application/json" } }),
      expected: "invalid JSON",
    },
  ];

  for (const scenario of failures) {
    test(`keeps both completed steps after a ${scenario.name} failure`, async () => {
      const workspace = await makeWorkspace();
      const stub = startStub(scenario.handler);
      const workflowPath = await writeAdaptive(
        workspace,
        "failure.json",
        twoSteps,
        adaptiveGeneration(stub.url, scenario.generation),
      );

      const result = await runCli(workspace, "workflow", "run", workflowPath);

      expect(result.code).toBe(1);
      expect(result.stderr).toContain("generation failed");
      expect(result.stderr).toContain(scenario.expected);
      expect(await calls(workspace)).toEqual(["inspect", "prepare"]);

      const saved = await state(workspace, runIdOf(result.stdout));
      expect(saved.status).toBe("failed");
      expect(saved.failedStep).toBeUndefined();
      expect(saved.steps.map((step) => [step.id, step.status])).toEqual([
        ["inspect", "completed"],
        ["prepare", "completed"],
      ]);
    });
  }

  test("swapping the HTTP adapter for the test adapter keeps steps and exit codes", async () => {
    const httpWorkspace = await makeWorkspace();
    const testWorkspace = await makeWorkspace();
    const stub = startStub((_request, call) =>
      call === 1
        ? json(proposal("verify", "check", { target: "artifact" }, { strict: true }))
        : json({ protocolVersion: 1, decision: "stop" }),
    );
    const steps = [{ id: "inspect", command: "record", args: { label: "inspect" } }];
    const httpPath = await writeAdaptive(
      httpWorkspace,
      "http.json",
      steps,
      adaptiveGeneration(stub.url),
    );
    const testPath = await writeAdaptive(
      testWorkspace,
      "test.json",
      steps,
      adaptiveGeneration("https://generator.example/v1/next-step"),
    );

    const httpResult = await runAdaptiveWorkflow({
      workflowPath: httpPath,
      runId: "run-swap-http",
      cwd: httpWorkspace.work,
      stateDir: httpWorkspace.stateDir,
    });
    const testResult = await runAdaptiveWorkflow({
      workflowPath: testPath,
      runId: "run-swap-test",
      cwd: testWorkspace.work,
      stateDir: testWorkspace.stateDir,
      adapter: new TestAdapter([
        proposal("verify", "check", { target: "artifact" }, { strict: true }),
        stop(),
      ]),
    });

    const shape = (result: AdaptiveWorkflowResult) => ({
      status: result.status,
      exitCode: result.exitCode,
      steps: result.steps.map((step) => [step.id, step.status, step.exitCode]),
      generated: result.generatedStepIds,
      stopReason: result.stopReason,
    });
    expect(shape(testResult)).toEqual(shape(httpResult));
    expect(await calls(testWorkspace)).toEqual(await calls(httpWorkspace));
  });
});
