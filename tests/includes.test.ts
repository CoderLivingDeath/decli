import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, validateConfig, runCli } from "@decli/core";

const fixtures = fileURLToPath(new URL("./fixtures/includes", import.meta.url));

function fixture(name: string): string {
  return join(fixtures, name);
}

interface RawConfig {
  commands: Record<
    string,
    {
      args?: unknown[];
      options?: unknown[];
      handler?: string;
    }
  >;
}

describe("$include", () => {
  test("resolves nested fragments, array splicing and multiple files", async () => {
    const raw = (await loadConfig(fixture("root.json"))) as RawConfig;

    expect(Object.keys(raw.commands)).toEqual(["greet", "ping"]);
    expect(raw.commands.greet?.args).toHaveLength(2);
    expect(raw.commands.greet?.options).toHaveLength(1);
    expect(raw.commands.ping?.handler).toBe("./handlers/ping.ts#run");

    const result = validateConfig(raw);
    expect(result.ok).toBe(true);
  });

  test("resolves includes relative to the file that contains them", async () => {
    const raw = (await loadConfig(fixture("root.json"))) as RawConfig;

    expect(raw.commands.greet?.args).toEqual([
      {
        name: "name",
        type: "string",
        description: "Person to greet",
        required: true,
      },
      {
        name: "words",
        type: "string",
        description: "Extra words",
        variadic: true,
        default: [],
      },
    ]);
  });

  test("runs a config assembled from snippets", async () => {
    let stdout = "";
    let stderr = "";

    const code = await runCli({
      configPath: fixture("root.json"),
      argv: ["greet", "World", "and", "friends"],
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toBe("");
  });

  test("detects circular includes", async () => {
    await expect(loadConfig(fixture("cycle-a.json"))).rejects.toThrow(
      "circular $include",
    );
  });

  test("rejects $include with sibling keys", async () => {
    await expect(loadConfig(fixture("invalid-directive.json"))).rejects.toThrow(
      '"$include" must be the only key',
    );
  });

  test("rejects a non-string $include", async () => {
    await expect(loadConfig(fixture("invalid-type.json"))).rejects.toThrow(
      '"$include" must be a file path',
    );
  });

  test("rejects duplicate keys when merging objects", async () => {
    await expect(loadConfig(fixture("duplicate-root.json"))).rejects.toThrow(
      'duplicate key "same"',
    );
  });

  test("concatenates multiple array includes without flattening nested arrays", async () => {
    const raw = (await loadConfig(fixture("array-root.json"))) as {
      values: unknown[];
    };

    expect(raw.values).toEqual(["a", "b", "c", ["d"]]);
  });

  test("rejects multiple includes with mixed value types", async () => {
    await expect(loadConfig(fixture("mixed-root.json"))).rejects.toThrow(
      "must be all objects or all arrays",
    );
  });

  test("rejects an empty include list", async () => {
    await expect(loadConfig(fixture("empty-include.json"))).rejects.toThrow(
      "requires at least one path",
    );
  });

  test("reports a missing include file with context", async () => {
    await expect(loadConfig(fixture("missing-root.json"))).rejects.toThrow(
      'cannot $include "./does-not-exist.json"',
    );
  });

  test("rejects absolute include paths", async () => {
    const dir = await mkdtemp(join(tmpdir(), "decli-include-"));

    try {
      const target = join(dir, "fragment.json");
      await writeFile(target, "{}\n", "utf8");
      await writeFile(
        join(dir, "root.json"),
        JSON.stringify({ $include: target }),
        "utf8",
      );

      await expect(loadConfig(join(dir, "root.json"))).rejects.toThrow(
        "paths must be relative",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
