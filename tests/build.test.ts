import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-build-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

function run(command: string[], cwd: string): Result {
  const result = Bun.spawnSync({
    cmd: command,
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const decoder = new TextDecoder();

  return {
    code: result.exitCode ?? -1,
    stdout: decoder.decode(result.stdout),
    stderr: decoder.decode(result.stderr),
  };
}

function build(configPath: string, cwd: string, ...args: string[]): Result {
  return run(
    [process.execPath, join(root, "apps/client/src/bin/decli.ts"), "build", "--config", configPath, ...args],
    cwd,
  );
}

function runBundle(file: string, cwd: string, ...args: string[]): Result {
  return run([process.execPath, file, ...args], cwd);
}

const jsonConfig = (commands: string, bundle = `{ "output": "./dist/cli.js" }`) => `{
  "specVersion": 1,
  "name": "bundle-cli",
  "bundle": ${bundle},
  "commands": { ${commands} }
}
`;

describe("decli build", () => {
  test("builds a single-file ESM bundle and runs it without the config", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(
      join(dir, "handlers.ts"),
      `export function run(ctx) {
  process.stdout.write("Hello " + String(ctx.namedArgs.name) + "\\n");
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      jsonConfig(`"greet": {
        "description": "Greet",
        "handler": "./handlers.ts#run",
        "args": [
          { "name": "name", "type": "string", "description": "Name", "required": true }
        ]
      }`),
      "utf8",
    );

    const built = build(configPath, dir);

    expect(built.code).toBe(0);
    expect(built.stdout).toContain("built ");
    expect(built.stdout).toContain("raw:");
    expect(built.stdout).toContain("gzip:");

    const output = join(dir, "dist", "cli.js");
    expect(await readdir(join(dir, "dist"))).toEqual(["cli.js"]);

    const result = runBundle(output, dir, "greet", "World");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("Hello World\n");
    expect(result.stderr).toBe("");

    const help = runBundle(output, dir, "--help");
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("bundle-cli");

    const version = runBundle(output, dir, "--version");
    expect(version.code).toBe(0);
    expect(version.stdout).toBe("bundle-cli\n");
  });

  test("uses the default output path when bundle.output is omitted", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "handlers.ts"), "export function run(): void {}\n", "utf8");
    await writeFile(
      configPath,
      `{
        "specVersion": 1,
        "name": "default-output",
        "commands": {
          "go": { "description": "Go", "handler": "./handlers.ts#run" }
        }
      }`,
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);
    expect(await readdir(join(dir, "dist"))).toEqual([
      "default-output.bundle.js",
    ]);
  });

  test("bundles assets with the configured text loader", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "message.txt"), "asset text\n", "utf8");
    await writeFile(
      join(dir, "handlers.ts"),
      `import message from "./message.txt";

export function run(): void {
  process.stdout.write(message);
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      jsonConfig(
        `"show": { "description": "Show", "handler": "./handlers.ts#run" }`,
        `{ "output": "./dist/cli.js", "assets": { ".txt": "text" } }`,
      ),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "show");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("asset text\n");
  });

  test("supports inline handlers from a TypeScript config", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.ts");

    await writeFile(
      configPath,
      `export default {
  specVersion: 1,
  name: "inline-bundle",
  bundle: { output: "./dist/cli.js" },
  commands: {
    greet: {
      description: "Greet",
      handler: (ctx) => {
        process.stdout.write("Inline " + String(ctx.namedArgs.name) + "\\n");
      },
      args: [
        { name: "name", type: "string", description: "Name", required: true }
      ]
    }
  }
};
`,
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "greet", "World");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("Inline World\n");
  });

  test("executes storages from the bundled CLI", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(
      join(dir, "handlers.ts"),
      `export async function run(ctx) {
  await ctx.storages.data.write({ ok: true });
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      `{
        "specVersion": 1,
        "name": "bundle-storage-cli",
        "bundle": { "output": "./dist/cli.js" },
        "storages": {
          "data": {
            "type": "custom",
            "base": "cwd",
            "path": "data.json",
            "kind": "file",
            "format": "json",
            "create": "onLoad",
            "cleanup": "never"
          }
        },
        "commands": {
          "write": {
            "description": "Write",
            "handler": "./handlers.ts#run"
          }
        }
      }`,
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "write");
    expect(result.code).toBe(0);
    expect(JSON.parse(await readFile(join(dir, "data.json"), "utf8"))).toEqual({
      ok: true,
    });
  });

  test("includes modules matched by bundle.include", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await mkdir(join(dir, "plugins"), { recursive: true });
    await writeFile(
      join(dir, "plugins", "probe.ts"),
      `globalThis.__decli_include_probe = true;\n`,
      "utf8",
    );
    await writeFile(
      join(dir, "handlers.ts"),
      `export function run(): number {
  return globalThis.__decli_include_probe === true ? 0 : 9;
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      jsonConfig(
        `"check": { "description": "Check", "handler": "./handlers.ts#run" }`,
        `{ "output": "./dist/cli.js", "include": ["./plugins/*.ts"] }`,
      ),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "check");
    expect(result.code).toBe(0);
  });

  test("fails when a referenced export does not exist", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "handlers.ts"), "export function run(): void {}\n", "utf8");
    await writeFile(
      configPath,
      jsonConfig(`"go": {
        "description": "Go",
        "handler": "./handlers.ts#missing"
      }`),
      "utf8",
    );

    const result = build(configPath, dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("error:");
  });

  test("builds and runs a CJS bundle", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(
      join(dir, "handlers.ts"),
      `export function run(ctx) {
  process.stdout.write("CJS " + String(ctx.namedArgs.name) + "\\n");
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      jsonConfig(
        `"greet": {
          "description": "Greet",
          "handler": "./handlers.ts#run",
          "args": [
            { "name": "name", "type": "string", "description": "Name", "required": true }
          ]
        }`,
        `{ "output": "./dist/cli.cjs", "format": "cjs" }`,
      ),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);
    expect(await readdir(join(dir, "dist"))).toEqual(["cli.cjs"]);

    const result = runBundle(join(dir, "dist", "cli.cjs"), dir, "greet", "World");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("CJS World\n");
  });

  test("builds deno and neutral platforms and runs the result", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(
      join(dir, "handlers.ts"),
      `export function run(): void {
  process.stdout.write("platform ok\\n");
}
`,
      "utf8",
    );

    for (const platform of ["deno", "neutral"]) {
      await writeFile(
        configPath,
        jsonConfig(
          `"go": { "description": "Go", "handler": "./handlers.ts#run" }`,
          `{ "output": "./dist-${platform}/cli.js", "platform": "${platform}" }`,
        ),
        "utf8",
      );

      expect(build(configPath, dir).code).toBe(0);

      const result = runBundle(join(dir, `dist-${platform}`, "cli.js"), dir, "go");
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("platform ok\n");
    }
  });

  test("reads the config at runtime when embedSpec is false", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");
    const config = {
      specVersion: 1,
      name: "external-spec",
      bundle: { output: "./dist/cli.js", embedSpec: false },
      commands: {
        go: { description: "Before", handler: "./handlers.ts#run" },
      },
    };

    await writeFile(
      join(dir, "handlers.ts"),
      `export function run(): void {
  process.stdout.write("external spec\\n");
}
`,
      "utf8",
    );
    await writeFile(configPath, JSON.stringify(config), "utf8");

    expect(build(configPath, dir).code).toBe(0);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "go");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("external spec\n");

    config.commands.go.description = "After";
    await writeFile(configPath, JSON.stringify(config), "utf8");

    const help = runBundle(join(dir, "dist", "cli.js"), dir, "--help");
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("After");
  });

  test("bundles file assets and runs them from the output directory", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "message.txt"), "file asset\n", "utf8");
    await writeFile(
      join(dir, "handlers.ts"),
      `import message from "./message.txt";
import { readFileSync } from "node:fs";

export function run(): void {
  process.stdout.write(readFileSync(new URL(message, import.meta.url), "utf8"));
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      jsonConfig(
        `"show": { "description": "Show", "handler": "./handlers.ts#run" }`,
        `{ "output": "./dist/cli.js", "assets": { ".txt": "file" } }`,
      ),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const files = await readdir(join(dir, "dist"));
    expect(files).toHaveLength(2);
    expect(files.some((file) => file.endsWith(".txt"))).toBe(true);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "show");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("file asset\n");
  });

  test("bundles dataurl assets", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "message.txt"), "data url asset\n", "utf8");
    await writeFile(
      join(dir, "handlers.ts"),
      `import message from "./message.txt";

export function run(): void {
  process.stdout.write(message);
}
`,
      "utf8",
    );
    await writeFile(
      configPath,
      jsonConfig(
        `"show": { "description": "Show", "handler": "./handlers.ts#run" }`,
        `{ "output": "./dist/cli.js", "assets": { ".txt": "dataurl" } }`,
      ),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "show");
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^data:text\/plain/);
  });

  test("emits a linked external source map", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "handlers.ts"), "export function run(): void {}\n", "utf8");
    await writeFile(
      configPath,
      jsonConfig(
        `"go": { "description": "Go", "handler": "./handlers.ts#run" }`,
        `{ "output": "./dist/cli.js", "sourcemap": "external" }`,
      ),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);

    const files = await readdir(join(dir, "dist"));
    expect(files.sort()).toEqual(["cli.js", "cli.js.map"]);
    expect(await readFile(join(dir, "dist", "cli.js"), "utf8")).toContain(
      "sourceMappingURL=cli.js.map",
    );

    const result = runBundle(join(dir, "dist", "cli.js"), dir, "go");
    expect(result.code).toBe(0);
  });

  test("keeps legal comments inline or at the end of the bundle", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(
      join(dir, "handlers.ts"),
      `/*! decli license */
export function run(): void {
  process.stdout.write("license ok\\n");
}
`,
      "utf8",
    );

    for (const mode of ["none", "inline", "eof"]) {
      await writeFile(
        configPath,
        jsonConfig(
          `"go": { "description": "Go", "handler": "./handlers.ts#run" }`,
          `{ "output": "./dist-${mode}/cli.js", "legalComments": "${mode}" }`,
        ),
        "utf8",
      );

      expect(build(configPath, dir).code).toBe(0);

      const text = await readFile(join(dir, `dist-${mode}`, "cli.js"), "utf8");

      if (mode === "none") {
        expect(text).not.toContain("decli license");
      } else {
        expect(text).toContain("decli license");
      }

      if (mode === "eof") {
        expect(text.trimEnd().endsWith("/*! decli license */")).toBe(true);
      }

      const result = runBundle(join(dir, `dist-${mode}`, "cli.js"), dir, "go");
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("license ok\n");
    }
  });

  test("rejects an unsupported format and extension pair with code 2", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "handlers.ts"), "export function run(): void {}\n", "utf8");
    await writeFile(
      configPath,
      jsonConfig(
        `"go": { "description": "Go", "handler": "./handlers.ts#run" }`,
        `{ "output": "./dist/cli.mjs", "format": "cjs" }`,
      ),
      "utf8",
    );

    const result = build(configPath, dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('cjs bundle output cannot use the ".mjs" extension');
  });

  test("requires --config", async () => {
    const dir = await makeDir();
    const result = run(
      [process.execPath, join(root, "apps/client/src/bin/decli.ts"), "build"],
      dir,
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--config is required");
  });

  test("prints --help for build mode", async () => {
    const dir = await makeDir();
    const result = run(
      [process.execPath, join(root, "apps/client/src/bin/decli.ts"), "build", "--help"],
      dir,
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: decli build");
    expect(result.stdout).toContain("--config");
  });

  test("embeds source maps without creating extra files", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "handlers.ts"), "export function run(): void {}\n", "utf8");
    await writeFile(
      configPath,
      jsonConfig(`"go": { "description": "Go", "handler": "./handlers.ts#run" }`),
      "utf8",
    );

    expect(build(configPath, dir, "--sourcemap").code).toBe(0);

    const files = await readdir(join(dir, "dist"));
    expect(files).toEqual(["cli.js"]);
    expect(await readFile(join(dir, "dist", "cli.js"), "utf8")).toContain(
      "sourceMappingURL=data:",
    );
  });

  test("can disable minification", async () => {
    const dir = await makeDir();
    const configPath = join(dir, "cli.json");

    await writeFile(join(dir, "handlers.ts"), "export function run(): void {}\n", "utf8");
    await writeFile(
      configPath,
      jsonConfig(`"go": { "description": "Go", "handler": "./handlers.ts#run" }`),
      "utf8",
    );

    expect(build(configPath, dir).code).toBe(0);
    const minified = await readFile(join(dir, "dist", "cli.js"), "utf8");

    await rm(join(dir, "dist"), { recursive: true, force: true });
    expect(build(configPath, dir, "--no-minify").code).toBe(0);
    const plain = await readFile(join(dir, "dist", "cli.js"), "utf8");

    expect(plain.length).toBeGreaterThan(minified.length);
  });
});
