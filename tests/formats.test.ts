import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, validateConfig } from "@decli/core";

const specDir = fileURLToPath(new URL("../spec", import.meta.url));
const fixturesDir = fileURLToPath(new URL("./fixtures", import.meta.url));

/** Убирает `$schema`/`$comment`, чтобы сравнивать примеры между синтаксисами. */
function stripComments(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripComments);
  }

  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (key === "$schema" || key === "$comment") {
        continue;
      }
      result[key] = stripComments(nested);
    }
    return result;
  }

  return value;
}

describe("config loader", () => {
  test("json, toml and yaml parse to the same object", async () => {
    const [json, toml, yaml] = await Promise.all([
      loadConfig(join(specDir, "example.json")),
      loadConfig(join(specDir, "example.toml")),
      loadConfig(join(specDir, "example.yaml")),
    ]);

    expect(stripComments(toml)).toEqual(stripComments(json));
    expect(stripComments(yaml)).toEqual(stripComments(json));
  });

  test("all four syntaxes of the reference example are valid", async () => {
    for (const file of [
      "example.json",
      "example.toml",
      "example.yaml",
      "example.config.ts",
    ]) {
      const result = validateConfig(await loadConfig(join(specDir, file)));
      expect(result.ok).toBe(true);
    }
  });

  test("typescript config keeps handlers as functions", async () => {
    const raw = (await loadConfig(join(specDir, "example.config.ts"))) as {
      commands: Record<string, { handler: unknown }>;
    };

    expect(typeof raw.commands.greet?.handler).toBe("function");
  });

  test("example projects resolve includes and validate", async () => {
    const root = fileURLToPath(new URL("..", import.meta.url));

    for (const file of [
      "examples/tasks/cli.json",
      "examples/project-management/cli.json",
    ]) {
      const result = validateConfig(await loadConfig(join(root, file)));

      expect(result.ok).toBe(true);
    }
  });

  test("valid fixtures load and validate", async () => {
    for (const file of [
      "minimal.json",
      "minimal.toml",
      "minimal.yaml",
      "minimal.config.ts",
    ]) {
      const result = validateConfig(await loadConfig(join(fixturesDir, "valid", file)));
      expect(result.ok).toBe(true);
    }
  });

  test("unsupported extension is rejected", async () => {
    await expect(loadConfig(join(specDir, "spec.md"))).rejects.toThrow(
      "unsupported config extension",
    );
  });

  test("typescript config without default export is rejected", async () => {
    await expect(loadConfig(join(fixturesDir, "ts", "no-export.ts"))).rejects.toThrow(
      "must export the config as a default export",
    );
  });
});
