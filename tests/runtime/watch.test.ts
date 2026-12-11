import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchCli } from "@decli/core";

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();

  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("timeout waiting for watch output");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const dirs: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-watch-"));
  dirs.push(dir);
  return dir;
}

const handlerSource = `import type { RunContext } from "decli";

export function run(ctx: RunContext): void {
  ctx.log("info", String(ctx.options.message));
}
`;

function configSource(message: string): string {
  return `{
  "specVersion": 1,
  "name": "watch-cli",
  "commands": {
    "run": {
      "description": "Run",
      "handler": "./handler.ts#run",
      "options": [
        {
          "name": "message",
          "long": "message",
          "type": "string",
          "description": "Message",
          "default": ${JSON.stringify(message)}
        }
      ]
    }
  }
}
`;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("--watch", () => {
  test("reloads the config and reruns the command", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");
    const controller = new AbortController();
    let stderr = "";

    await writeFile(join(dir, "handler.ts"), handlerSource);
    await writeFile(configPath, configSource("first"));

    const watching = watchCli({
      configPath,
      cwd: dir,
      argv: ["run"],
      signal: controller.signal,
      debounceMs: 20,
      stdout: { write: () => {} },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    await waitFor(() => stderr.includes("info: first"));
    await writeFile(configPath, configSource("second"));
    await waitFor(() => stderr.includes("info: second"));

    controller.abort();
    const code = await watching;

    expect(code).toBe(0);
    expect(stderr).toContain("watching");
    expect(stderr).toContain("restarting");
  });

  test("keeps watching after a config error", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");
    const controller = new AbortController();
    let stderr = "";

    await writeFile(join(dir, "handler.ts"), handlerSource);
    await writeFile(configPath, "{ \"broken\": true }\n");

    const watching = watchCli({
      configPath,
      cwd: dir,
      argv: ["run"],
      signal: controller.signal,
      debounceMs: 20,
      stdout: { write: () => {} },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    await waitFor(() => stderr.includes("invalid configuration"));
    await writeFile(configPath, configSource("recovered"));
    await waitFor(() => stderr.includes("info: recovered"));

    controller.abort();
    const code = await watching;

    expect(code).toBe(0);
  });
});