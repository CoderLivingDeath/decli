import { describe, expect, test } from "bun:test";
import {
  runEmbedded,
  StaticHandlerRegistry,
  type CliConfig,
  type Handler,
  type RunContext,
} from "@decli/core";
import { buildArgv, describeApp, type FormValues } from "../../packages/sdk/src/index";

let captured: RunContext[] = [];

const handler: Handler = (ctx) => {
  captured.push(ctx);
};

const config: CliConfig = {
  specVersion: 1,
  name: "parity",
  commands: {
    deploy: {
      description: "Deploy a build",
      handler,
      args: [
        { name: "target", type: "string", description: "Target", required: true },
        {
          name: "files",
          type: "string",
          description: "Files",
          variadic: true,
          default: [],
        },
      ],
      options: [
        {
          name: "mode",
          short: "m",
          long: "mode",
          type: "string",
          description: "Mode",
          choices: ["fast", "slow"],
          required: true,
        },
        {
          name: "tag",
          short: "t",
          long: "tag",
          type: "string",
          description: "Tag",
          repeatable: true,
        },
        {
          name: "verbose",
          long: "verbose",
          type: "boolean",
          description: "Verbose",
          default: true,
        },
        {
          name: "count",
          long: "count",
          type: "int",
          description: "Count",
          default: 3,
        },
      ],
    },
  },
};

const command = describeApp(config).commands[0]!;

async function run(argv: string[]): Promise<RunContext> {
  captured = [];
  let stderr = "";
  const code = await runEmbedded({
    config,
    handlers: new StaticHandlerRegistry(new Map()),
    argv,
    configPath: "parity.config.ts",
    cwd: process.cwd(),
    stdout: { write: () => {} },
    stderr: { write: (chunk) => { stderr += chunk; } },
  });

  expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  return captured[0]!;
}

describe("buildArgv", () => {
  test("maps arguments, options, repeats and boolean negation", () => {
    const values: FormValues = {
      args: { target: "prod", files: ["a.txt", "b.txt"] },
      options: { mode: "fast", tag: ["x", "y"], verbose: false, count: "3" },
    };

    expect(buildArgv(command, values)).toEqual([
      "prod",
      "a.txt",
      "b.txt",
      "--mode",
      "fast",
      "--tag",
      "x",
      "--tag",
      "y",
      "--no-verbose",
      "--count",
      "3",
    ]);
  });

  test("omits unset optional fields so declared defaults apply", () => {
    const values: FormValues = {
      args: { target: "prod", files: [] },
      options: { mode: "slow" },
    };

    expect(buildArgv(command, values)).toEqual(["prod", "--mode", "slow"]);
  });

  test("refuses to build a partial argv for an unsupported command", () => {
    const unsupported = describeApp({
      specVersion: 1,
      name: "demo",
      commands: {
        weird: {
          description: "Unsupported field",
          handler: "./handlers.ts#run",
          options: [
            {
              name: "when",
              short: "w",
              long: "when",
              type: "date",
              description: "When",
            },
          ],
        },
      },
    } as unknown as CliConfig).commands[0]!;

    expect(() => buildArgv(unsupported, {})).toThrow(/cannot be represented/);
  });

  test("form argv and CLI argv produce the same handler input", async () => {
    const values: FormValues = {
      args: { target: "prod", files: ["a.txt", "b.txt"] },
      options: { mode: "fast", tag: ["x", "y"], verbose: false, count: "3" },
    };

    const fromForm = await run([...command.path, ...buildArgv(command, values)]);
    const fromCli = await run([
      "deploy",
      "prod",
      "a.txt",
      "b.txt",
      "--mode",
      "fast",
      "--tag",
      "x",
      "--tag",
      "y",
      "--no-verbose",
      "--count",
      "3",
    ]);

    expect(fromForm.namedArgs).toEqual(fromCli.namedArgs);
    expect(fromForm.options).toEqual(fromCli.options);
    expect(fromForm.namedArgs.target).toBe("prod");
    expect(fromForm.namedArgs.files).toEqual(["a.txt", "b.txt"]);
    expect(fromForm.options.mode).toBe("fast");
    expect(fromForm.options.tag).toEqual(["x", "y"]);
    expect(fromForm.options.verbose).toBe(false);
    expect(fromForm.options.count).toBe(3);
  });

  test("defaults stay in effect when the form leaves them untouched", async () => {
    const values: FormValues = {
      args: { target: "prod", files: [] },
      options: { mode: "slow" },
    };
    const argv = buildArgv(command, values);
    const context = await run([...command.path, ...argv]);

    expect(argv).not.toContain("--count");
    expect(argv).not.toContain("--verbose");
    expect(context.options.count).toBe(3);
    expect(context.options.verbose).toBe(true);
    expect(context.options.tag).toBeUndefined();
  });
});
