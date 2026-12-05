import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "@decli/core";

const dirs: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-hooks-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("lifecycle hook order", () => {
  test("runs hooks around parsing, validation and handler in order", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      `import { appendFileSync } from "node:fs";
import { join } from "node:path";

const mark = (ctx, name) =>
  appendFileSync(join(ctx.cwd, "order.txt"), name + "\\n", "utf8");

export default {
  specVersion: 1,
  name: "hooks-order",
  hooks: [
    { event: "beforeParse", handler: (ctx) => mark(ctx, "beforeParse") },
    { event: "afterParse", handler: (ctx) => mark(ctx, "afterParse") },
    { event: "beforeRun", handler: (ctx) => mark(ctx, "beforeRun") },
    { event: "afterRun", handler: (ctx) => mark(ctx, "afterRun") }
  ],
  commands: {
    go: {
      description: "Go",
      handler: (ctx) => mark(ctx, "handler")
    }
  }
};
`,
      "utf8",
    );

    let stderr = "";
    const code = await runCli({
      configPath,
      cwd: dir,
      argv: ["go"],
      stdout: { write: () => {} },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect((await readFile(join(dir, "order.txt"), "utf8")).trim().split("\n")).toEqual([
      "beforeParse",
      "afterParse",
      "beforeRun",
      "handler",
      "afterRun",
    ]);
  });
});
