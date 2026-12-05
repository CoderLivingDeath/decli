import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "@decli/core";

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  configPath: string,
  cwd: string,
  argv: string[],
  options: { appDir?: string; tempDir?: string } = {},
): Promise<RunResult> {
  let stdout = "";
  let stderr = "";

  const code = await runCli({
    configPath,
    cwd,
    argv,
    ...options,
    stdout: { write: (chunk) => { stdout += chunk; } },
    stderr: { write: (chunk) => { stderr += chunk; } },
  });

  return { code, stdout, stderr };
}

const dirs: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-storage-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function configSource(storages: string, commands: string): string {
  return `export default {
  specVersion: 1,
  name: "storage-cli",
  storages: { ${storages} },
  commands: { ${commands} }
};
`;
}

describe("storages", () => {
  test("creates and reads/writes a config storage", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `data: {
          type: "config",
          format: "json",
          base: "cwd",
          path: "data.json",
          create: "onLoad",
          cleanup: "never",
          initial: { value: 7 }
        }`,
        `read: {
          description: "Read",
          handler: async (ctx) => {
            const value = await ctx.storages.data.read();
            return value.value === 7 ? 0 : 9;
          }
        },
        write: {
          description: "Write",
          handler: async (ctx) => {
            await ctx.storages.data.write({ value: 9 });
          }
        }`,
      ),
    );

    expect((await run(configPath, dir, ["read"])).code).toBe(0);
    expect((await run(configPath, dir, ["write"])).code).toBe(0);
    expect(JSON.parse(await readFile(join(dir, "data.json"), "utf8"))).toEqual({
      value: 9,
    });
  });

  test("validates required env keys and creates an env storage", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");
    const envPath = join(dir, ".env.local");

    await writeFile(envPath, "TOKEN=from-file\n", "utf8");
    await writeFile(
      configPath,
      configSource(
        `envFile: {
          type: "env",
          base: "cwd",
          path: ".env.local",
          requiredKeys: ["TOKEN"],
          required: true,
          create: "never",
          cleanup: "never"
        }`,
        `check: {
          description: "Check",
          handler: async (ctx) => {
            return (await ctx.storages.envFile.get("TOKEN")) === "from-file" ? 0 : 9;
          }
        }`,
      ),
    );

    expect((await run(configPath, dir, ["check"])).code).toBe(0);

    const missingConfig = join(dir, "cli-missing.ts");
    await writeFile(
      missingConfig,
      configSource(
        `envFile: {
          type: "env",
          base: "cwd",
          path: ".env.missing",
          requiredKeys: ["TOKEN"],
          required: true,
          create: "never",
          cleanup: "never"
        }`,
        `check: { description: "Check", handler: () => 0 }`,
      ),
    );

    const missing = await run(missingConfig, dir, ["check"]);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("does not exist");

    await writeFile(join(dir, ".env.empty"), "OTHER=1\n", "utf8");
    const invalidKeysConfig = join(dir, "cli-invalid-keys.ts");
    await writeFile(
      invalidKeysConfig,
      configSource(
        `envFile: {
          type: "env",
          base: "cwd",
          path: ".env.empty",
          requiredKeys: ["TOKEN"],
          required: true,
          create: "never",
          cleanup: "never"
        }`,
        `check: { description: "Check", handler: () => 0 }`,
      ),
    );

    const invalidKeys = await run(invalidKeysConfig, dir, ["check"]);
    expect(invalidKeys.code).toBe(2);
    expect(invalidKeys.stderr).toContain('missing required env key "TOKEN"');

    const createdConfig = join(dir, "cli-created.ts");
    await writeFile(
      createdConfig,
      configSource(
        `envFile: {
          type: "env",
          base: "cwd",
          path: ".env.created",
          requiredKeys: ["TOKEN"],
          create: "onLoad",
          cleanup: "never",
          initial: { TOKEN: "from-init" }
        }`,
        `check: {
          description: "Check",
          handler: async (ctx) => {
            return (await ctx.storages.envFile.get("TOKEN")) === "from-init" ? 0 : 9;
          }
        }`,
      ),
    );

    expect((await run(createdConfig, dir, ["check"])).code).toBe(0);
    expect(await readFile(join(dir, ".env.created"), "utf8")).toContain(
      "TOKEN=from-init",
    );
  });

  test("routes ctx.log and explicit messages to a log storage", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `logs: {
          type: "log",
          base: "cwd",
          path: "logs/app.jsonl",
          format: "jsonl",
          level: "info",
          sink: true,
          create: "onLoad",
          cleanup: "never"
        }`,
        `write: {
          description: "Write",
          handler: (ctx) => {
            ctx.log("warn", "via ctx.log");
            ctx.storages.logs.write("error", "direct");
          }
        }`,
      ),
    );

    const first = await run(configPath, dir, ["write"]);
    expect(first.code).toBe(0);
    expect(first.stderr).toContain("warn: via ctx.log");

    const second = await run(configPath, dir, ["write"]);
    expect(second.code).toBe(0);

    const lines = (await readFile(join(dir, "logs", "app.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { level: string; message: string });

    expect(lines.map((line) => [line.level, line.message])).toEqual([
      ["warn", "via ctx.log"],
      ["error", "direct"],
      ["warn", "via ctx.log"],
      ["error", "direct"],
    ]);
  });

  test("resolves app and cwd bases independently", async () => {
    const dir = await makeDir();
    const appDir = join(dir, "app");
    const runDir = join(dir, "run");
    const configPath = join(appDir, "cli.ts");

    await mkdir(appDir, { recursive: true });
    await mkdir(runDir, { recursive: true });
    await writeFile(join(appDir, "data.json"), JSON.stringify({ where: "app" }));
    await writeFile(join(runDir, "data.json"), JSON.stringify({ where: "cwd" }));
    await writeFile(
      configPath,
      configSource(
        `appData: {
          type: "config",
          format: "json",
          base: "app",
          path: "data.json",
          create: "never",
          required: true,
          cleanup: "never"
        },
        cwdData: {
          type: "config",
          format: "json",
          base: "cwd",
          path: "data.json",
          create: "never",
          required: true,
          cleanup: "never"
        }`,
        `check: {
          description: "Check",
          handler: async (ctx) => {
            const app = await ctx.storages.appData.read();
            const cwd = await ctx.storages.cwdData.read();
            return app.where === "app" && cwd.where === "cwd" ? 0 : 9;
          }
        }`,
      ),
    );

    const result = await run(configPath, runDir, ["check"], {
      appDir,
      tempDir: join(dir, "tmp"),
    });

    expect(result.code).toBe(0);
  });

  test("creates temp storages on run and removes them afterwards", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");
    const tempDir = join(dir, "tmp");

    await writeFile(
      configPath,
      configSource(
        `report: {
          type: "custom",
          base: "cwd",
          path: "report.txt",
          kind: "file",
          create: "onLoad",
          cleanup: "never"
        },
        scratch: {
          type: "temp",
          base: "temp",
          kind: "dir",
          prefix: "decli-test-",
          create: "onRun",
          cleanup: "always"
        }`,
        `write: {
          description: "Write",
          handler: async (ctx) => {
            await ctx.storages.report.write(ctx.storages.scratch.path);
          }
        }`,
      ),
    );

    const result = await run(configPath, dir, ["write"], { tempDir });
    expect(result.code).toBe(0);

    const scratchPath = await readFile(join(dir, "report.txt"), "utf8");
    expect(scratchPath.startsWith(tempDir)).toBe(true);
    await expect(stat(scratchPath)).rejects.toThrow();
  });

  test("supports lazy onAccess creation", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `cache: {
          type: "config",
          format: "json",
          base: "cwd",
          path: "cache.json",
          create: "onAccess",
          cleanup: "never",
          initial: {}
        }`,
        `skip: { description: "Skip", handler: () => 0 },
        touch: {
          description: "Touch",
          handler: async (ctx) => {
            await ctx.storages.cache.read();
          }
        }`,
      ),
    );

    expect((await run(configPath, dir, ["skip"])).code).toBe(0);
    await expect(stat(join(dir, "cache.json"))).rejects.toThrow();

    expect((await run(configPath, dir, ["touch"])).code).toBe(0);
    expect((await stat(join(dir, "cache.json"))).isFile()).toBe(true);
  });

  test("runs a storage validator and reports its issue", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `data: {
          type: "config",
          format: "json",
          base: "cwd",
          path: "data.json",
          create: "onLoad",
          cleanup: "never",
          initial: { ok: false },
          validate: (value) => value.ok === true ? undefined : "data is not ok"
        }`,
        `check: { description: "Check", handler: () => 0 }`,
      ),
    );

    const result = await run(configPath, dir, ["check"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("data is not ok");
  });

  test("reports a missing required storage before running the handler", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `data: {
          type: "config",
          format: "json",
          base: "cwd",
          path: "missing.json",
          create: "never",
          required: true,
          cleanup: "never"
        }`,
        `check: { description: "Check", handler: () => 0 }`,
      ),
    );

    const result = await run(configPath, dir, ["check"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("does not exist");
  });

  test("applies onSuccess and onError cleanup policies", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `successFile: {
          type: "custom",
          base: "cwd",
          path: "success.txt",
          kind: "file",
          create: "onLoad",
          cleanup: "onSuccess"
        },
        errorFile: {
          type: "custom",
          base: "cwd",
          path: "error.txt",
          kind: "file",
          create: "onLoad",
          cleanup: "onError"
        }`,
        `ok: { description: "Ok", handler: () => 0 },
        fail: { description: "Fail", handler: () => 1 }`,
      ),
    );

    expect((await run(configPath, dir, ["ok"])).code).toBe(0);
    await expect(stat(join(dir, "success.txt"))).rejects.toThrow();
    expect((await stat(join(dir, "error.txt"))).isFile()).toBe(true);

    await rm(join(dir, "error.txt"), { force: true });
    expect((await run(configPath, dir, ["fail"])).code).toBe(1);
    await expect(stat(join(dir, "error.txt"))).rejects.toThrow();
    expect((await stat(join(dir, "success.txt"))).isFile()).toBe(true);
  });

  test("does not create storages for --help or --version", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `early: {
          type: "custom",
          base: "cwd",
          path: "early.txt",
          kind: "file",
          create: "onLoad",
          cleanup: "never"
        }`,
        `go: { description: "Go", handler: () => 0 }`,
      ),
    );

    for (const argv of [["--help"], ["go", "--help"], ["--version"]]) {
      expect((await run(configPath, dir, argv)).code).toBe(0);
      await expect(stat(join(dir, "early.txt"))).rejects.toThrow();
    }
  });

  test("does not run onRun creation when a command validator rejects", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `late: {
          type: "custom",
          base: "cwd",
          path: "late.txt",
          kind: "file",
          create: "onRun",
          cleanup: "always"
        }`,
        `check: {
          description: "Check",
          handler: () => 0,
          validate: () => "rejected"
        }`,
      ),
    );

    const result = await run(configPath, dir, ["check"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("rejected");
    await expect(stat(join(dir, "late.txt"))).rejects.toThrow();
  });

  test("filters log storage messages by level", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `logs: {
          type: "log",
          base: "cwd",
          path: "logs/app.log",
          format: "text",
          level: "warn",
          sink: true,
          create: "onLoad",
          cleanup: "never"
        }`,
        `write: {
          description: "Write",
          handler: (ctx) => {
            ctx.log("info", "ctx-info");
            ctx.log("warn", "ctx-warn");
            ctx.storages.logs.write("info", "direct-info");
            ctx.storages.logs.write("warn", "direct-warn");
          }
        }`,
      ),
    );

    expect((await run(configPath, dir, ["write"])).code).toBe(0);

    expect(await readFile(join(dir, "logs", "app.log"), "utf8")).toBe(
      "warn: ctx-warn\nwarn: direct-warn\n",
    );
  });

  test("rejects paths outside the selected base", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `data: {
          type: "custom",
          base: "cwd",
          path: "../outside.txt",
          kind: "file",
          create: "never",
          cleanup: "never"
        }`,
        `go: { description: "Go", handler: () => 0 }`,
      ),
    );

    const result = await run(configPath, dir, ["go"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("must stay inside");
  });

  test("rejects absolute storage paths", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");
    const absolute = JSON.stringify(join(dir, "absolute.txt"));

    await writeFile(
      configPath,
      configSource(
        `data: {
          type: "custom",
          base: "cwd",
          path: ${absolute},
          kind: "file",
          create: "never",
          cleanup: "never"
        }`,
        `go: { description: "Go", handler: () => 0 }`,
      ),
    );

    const result = await run(configPath, dir, ["go"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("must be relative");
  });

  test("rejects storages that share the same path", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `first: {
          type: "custom",
          base: "cwd",
          path: "same.txt",
          kind: "file",
          create: "never",
          cleanup: "never"
        },
        second: {
          type: "custom",
          base: "cwd",
          path: "same.txt",
          kind: "file",
          create: "never",
          cleanup: "never"
        }`,
        `go: { description: "Go", handler: () => 0 }`,
      ),
    );

    const result = await run(configPath, dir, ["go"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("same path");
  });

  test("reads and writes a custom file storage with a format", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `state: {
          type: "custom",
          base: "cwd",
          path: "state.json",
          kind: "file",
          format: "json",
          create: "onLoad",
          cleanup: "never",
          initial: { count: 1 }
        }`,
        `read: {
          description: "Read",
          handler: async (ctx) => {
            const value = await ctx.storages.state.read();
            return value.count === 1 ? 0 : 9;
          }
        },
        write: {
          description: "Write",
          handler: async (ctx) => {
            await ctx.storages.state.write({ count: 2 });
          }
        }`,
      ),
    );

    expect((await run(configPath, dir, ["read"])).code).toBe(0);
    expect((await run(configPath, dir, ["write"])).code).toBe(0);
    expect(JSON.parse(await readFile(join(dir, "state.json"), "utf8"))).toEqual({
      count: 2,
    });
  });

  test("writes an env storage", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      configSource(
        `envFile: {
          type: "env",
          base: "cwd",
          path: ".env.write",
          create: "onLoad",
          cleanup: "never",
          initial: { TOKEN: "old" }
        }`,
        `write: {
          description: "Write",
          handler: async (ctx) => {
            await ctx.storages.envFile.write({ TOKEN: "new" });
          }
        }`,
      ),
    );

    expect((await run(configPath, dir, ["write"])).code).toBe(0);
    expect(await readFile(join(dir, ".env.write"), "utf8")).toContain(
      "TOKEN=new",
    );
  });
});
