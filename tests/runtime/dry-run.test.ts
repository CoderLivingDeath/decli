import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "@decli/core";

const fixtures = fileURLToPath(new URL("../fixtures/runtime", import.meta.url));

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  configPath: string,
  argv: string[],
  cwd?: string,
): Promise<RunResult> {
  let stdout = "";
  let stderr = "";

  const code = await runCli({
    configPath,
    argv,
    ...(cwd === undefined ? {} : { cwd }),
    stdout: { write: (chunk) => { stdout += chunk; } },
    stderr: { write: (chunk) => { stderr += chunk; } },
  });

  return { code, stdout, stderr };
}

const dirs: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-dry-run-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("--dry-run", () => {
  test("shows the resolved command and values without the handler", async () => {
    const result = await run(join(fixtures, "cli.json"), [
      "greet",
      "World",
      "--times",
      "2",
      "--dry-run",
    ]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Command: runtime-cli greet");
    expect(result.stdout).toContain('name: "World"');
    expect(result.stdout).toContain("times: 2");
    expect(result.stdout).toContain("shout: false");
    expect(result.stdout).not.toContain("Hello World");
  });

  test("works before the command name", async () => {
    const result = await run(join(fixtures, "cli.json"), [
      "--dry-run",
      "greet",
      "World",
    ]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Command: runtime-cli greet");
    expect(result.stdout).not.toContain("Hello World");
  });

  test("shows values from env and defaults", async () => {
    let stdout = "";
    const code = await runCli({
      configPath: join(fixtures, "cli.json"),
      argv: ["check-env", "--dry-run"],
      env: { RUNTIME_TOKEN: "secret" },
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: () => {} },
    });

    expect(code).toBe(0);
    expect(stdout).toContain('token: "secret"');
  });

  test("still validates values", async () => {
    const result = await run(join(fixtures, "cli.json"), [
      "greet",
      "nobody",
      "--dry-run",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("name must not be nobody");
    expect(result.stdout).toBe("");
  });

  test("does not create or write storages", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      `export default {
  specVersion: 1,
  name: "dry-cli",
  storages: {
    data: {
      type: "config",
      format: "json",
      base: "cwd",
      path: "data.json",
      create: "onLoad",
      cleanup: "never",
      initial: { value: 1 }
    }
  },
  commands: {
    write: {
      description: "Write",
      handler: async (ctx) => {
        await ctx.storages.data.write({ value: 2 });
      }
    }
  }
};
`,
    );

    const dry = await run(configPath, ["write", "--dry-run"], dir);
    expect(dry.code).toBe(0);
    expect(existsSync(join(dir, "data.json"))).toBe(false);

    const real = await run(configPath, ["write"], dir);
    expect(real.code).toBe(0);
    expect(existsSync(join(dir, "data.json"))).toBe(true);
  });
});