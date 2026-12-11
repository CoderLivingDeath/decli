import { afterEach, describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_MAX_STEPS,
  DEFAULT_TIMEOUT_MS,
  TestAdapter,
  loadAdaptiveDocument,
  parseGeneration,
  runAdaptiveWorkflow,
} from "../../packages/generation/src/index";
import { WorkflowDefinitionError } from "../../packages/workflow/src/index";
import { calls, cleanup, fixtures, generation, makeWorkspace, stop } from "./helpers";

afterEach(cleanup);

const formats = ["adaptive.json", "adaptive.toml", "adaptive.yaml", "adaptive.ts"];

const invalid: Array<[string, string]> = [
  ["generation-empty.json", "workflow.generation"],
  ["generation-unknown-field.json", 'unknown field "retries"'],
  ["empty-steps.json", "workflow.steps must be a non-empty array"],
  ["bad-timeout.json", "workflow.generation.timeoutMs must be an integer in 1000..300000"],
  ["bad-max-steps.json", "workflow.generation.maxSteps must be an integer in 1..64"],
  ["bad-token-env.json", "workflow.generation.tokenEnv must match"],
  ["relative-endpoint.json", "must be an absolute URL"],
  ["insecure-endpoint.json", "must use https outside loopback"],
  ["reserved-token-env.json", "must not name the client credential"],
];

describe("adaptive document", () => {
  test("JSON, TOML, YAML and TS forms yield the same plan, generation block and digest", async () => {
    const documents = await Promise.all(
      formats.map((file) => loadAdaptiveDocument(join(fixtures, file))),
    );

    for (const document of documents) {
      expect(document).toBeDefined();
      expect(document!.definition.name).toBe("generation");
      expect(document!.definition.steps).toEqual([
        { id: "inspect", command: "record", args: { label: "inspect" } },
      ]);
      expect(document!.generation).toEqual({
        adapter: "http",
        endpoint: "https://generator.example/v1/next-step",
        tokenEnv: "DECLI_GENERATION_TOKEN",
        timeoutMs: DEFAULT_TIMEOUT_MS,
        maxSteps: DEFAULT_MAX_STEPS,
      });
    }

    const digests = new Set(documents.map((document) => document!.digest));
    expect(digests.size).toBe(1);
  });

  test("expands $include before validation and keeps the same digest", async () => {
    const included = await loadAdaptiveDocument(join(fixtures, "adaptive-include.json"));
    const plain = await loadAdaptiveDocument(join(fixtures, "adaptive.json"));

    expect(included?.definition).toEqual(plain?.definition);
    expect(included?.generation).toEqual(plain?.generation);
    expect(included?.digest).toBe(plain?.digest);
  });

  test("a document without generation stays static", async () => {
    expect(await loadAdaptiveDocument(join(fixtures, "workflow.json"))).toBeUndefined();

    const workspace = await makeWorkspace();
    const result = await runAdaptiveWorkflow({
      workflowPath: join(fixtures, "workflow.json"),
      runId: "run-static",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter: new TestAdapter([stop()]),
    });

    expect(result.status).toBe("invalid");
    expect(result.exitCode).toBe(2);
    expect(result.error?.kind).toBe("invalid-document");
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("applies generation defaults for omitted limits", () => {
    expect(
      parseGeneration({
        adapter: "http",
        endpoint: "https://generator.example/v1/next-step",
      }),
    ).toEqual({
      adapter: "http",
      endpoint: "https://generator.example/v1/next-step",
      timeoutMs: DEFAULT_TIMEOUT_MS,
      maxSteps: DEFAULT_MAX_STEPS,
    });
  });

  for (const [file, message] of invalid) {
    test(`rejects ${file} before the first step`, async () => {
      const workspace = await makeWorkspace();
      const workflowPath = join(fixtures, "invalid", file);

      await expect(loadAdaptiveDocument(workflowPath)).rejects.toThrow(
        WorkflowDefinitionError,
      );
      await expect(loadAdaptiveDocument(workflowPath)).rejects.toThrow(message);

      const result = await runAdaptiveWorkflow({
        workflowPath,
        runId: `run-${file.replaceAll(".json", "")}`,
        cwd: workspace.cwd,
        stateDir: workspace.stateDir,
        adapter: new TestAdapter([stop()]),
      });

      expect(result.status).toBe("invalid");
      expect(result.exitCode).toBe(2);
      expect(result.error?.kind).toBe("invalid-document");
      expect(result.error?.message).toContain(message);
      expect(await calls(workspace.cwd)).toEqual([]);
    });
  }

  test("rejects a workflow subset error with exit 2 and no handler call", async () => {
    const workspace = await makeWorkspace();
    const workflowPath = join(workspace.root, "duplicate.json");
    await writeFile(
      workflowPath,
      JSON.stringify({
        specVersion: 1,
        name: "generation",
        config: join(fixtures, "cli.ts"),
        steps: [
          { id: "inspect", command: "record", args: { label: "inspect" } },
          { id: "inspect", command: "record", args: { label: "again" } },
        ],
        generation: generation(),
      }),
      "utf8",
    );

    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-duplicate",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter: new TestAdapter([stop()]),
    });

    expect(result.exitCode).toBe(2);
    expect(result.error?.message).toContain('duplicate step id "inspect"');
    expect(await calls(workspace.cwd)).toEqual([]);
  });

  test("the canonical digest covers the generation block and is used by the request and state", async () => {
    const workspace = await makeWorkspace();
    const source = await readFile(join(fixtures, "adaptive.json"), "utf8");
    const workflowPath = join(workspace.root, "changed.json");
    const changed = JSON.parse(source) as Record<string, unknown>;
    changed.generation = generation({
      endpoint: "https://other.example/v1/next-step",
    });
    await writeFile(workflowPath, JSON.stringify(changed), "utf8");

    const original = await loadAdaptiveDocument(join(fixtures, "adaptive.json"));
    const modified = await loadAdaptiveDocument(workflowPath);
    expect(modified?.digest).not.toBe(original?.digest);

    await writeFile(
      workflowPath,
      JSON.stringify({ ...(JSON.parse(source) as object), config: join(fixtures, "cli.ts") }),
      "utf8",
    );
    const adapter = new TestAdapter([stop()]);
    const result = await runAdaptiveWorkflow({
      workflowPath,
      runId: "run-digest",
      cwd: workspace.cwd,
      stateDir: workspace.stateDir,
      adapter,
    });
    const document = await loadAdaptiveDocument(workflowPath);

    expect(result.exitCode).toBe(0);
    expect(adapter.calls[0]!.workflow.digest).toBe(document!.digest);
    const state = JSON.parse(
      await readFile(
        join(workspace.stateDir, "generation", "run-digest.json"),
        "utf8",
      ),
    ) as { workflowDigest: string };
    expect(state.workflowDigest).toBe(document!.digest);
  });
});
