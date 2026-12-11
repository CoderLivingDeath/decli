import { describe, expect, test } from "bun:test";
import type { CliConfig } from "@decli/core";
import { describeApp, listCommands } from "../../packages/sdk/src/index";

const config: CliConfig = {
  specVersion: 1,
  name: "demo",
  version: "1.0.0",
  description: "Descriptor fixture",
  commands: {
    noop: { description: "Do nothing", handler: "./handlers.ts#run" },
    types: {
      description: "Every value type",
      handler: "./handlers.ts#run",
      args: [
        { name: "input", type: "string", description: "Text input", required: true },
        { name: "target", type: "path", description: "Target path" },
        { name: "count", type: "int", description: "Count", default: 2 },
        { name: "ratio", type: "float", description: "Ratio" },
        { name: "flag", type: "boolean", description: "Flag" },
        { name: "data", type: "json", description: "Data" },
        { name: "items", type: "string", description: "Items", variadic: true },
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
          name: "token",
          short: "k",
          long: "token",
          type: "string",
          description: "Token",
          env: "DEMO_TOKEN",
          secret: true,
        },
        {
          name: "verbose",
          long: "verbose",
          type: "boolean",
          description: "Verbose",
          default: true,
        },
      ],
    },
    "secret-cmd": {
      description: "Hidden helper",
      handler: "./handlers.ts#run",
      hidden: true,
    },
    old: {
      description: "Old command",
      handler: "./handlers.ts#run",
      deprecated: "use noop",
    },
    deploy: {
      description: "Deploy group",
      commands: {
        status: { description: "Deployment status", handler: "./handlers.ts#run" },
      },
    },
  },
};

describe("describeApp", () => {
  test("describes flat and nested commands with canonical paths", () => {
    const app = describeApp(config);

    expect(app.name).toBe("demo");
    expect(app.version).toBe("1.0.0");
    expect(app.commands.map((command) => command.name)).toEqual([
      "noop",
      "types",
      "secret-cmd",
      "old",
      "deploy status",
    ]);

    const nested = app.commands.find((command) => command.name === "deploy status")!;
    expect(nested.path).toEqual(["deploy", "status"]);
    expect(nested.invocation).toBe("decli run demo deploy status");
  });

  test("keeps field types, defaults, choices, required and flags", () => {
    const command = describeApp(config).commands.find(
      (candidate) => candidate.name === "types",
    )!;

    expect(command.runnable).toBe(true);
    expect(command.args.map((arg) => arg.kind)).toEqual(
      new Array(command.args.length).fill("argument"),
    );
    expect(command.args.map((arg) => arg.type)).toEqual([
      "string",
      "path",
      "int",
      "float",
      "boolean",
      "json",
      "string",
    ]);
    expect(command.args.find((arg) => arg.name === "input")!.required).toBe(true);
    expect(command.args.find((arg) => arg.name === "count")!.default).toBe(2);
    expect(command.args.find((arg) => arg.name === "items")!.variadic).toBe(true);

    const mode = command.options.find((option) => option.name === "mode")!;
    expect(mode.choices).toEqual(["fast", "slow"]);
    expect(mode.required).toBe(true);

    expect(command.options.find((option) => option.name === "tag")!.repeatable).toBe(
      true,
    );

    const token = command.options.find((option) => option.name === "token")!;
    expect(token.env).toBe("DEMO_TOKEN");
    expect(token.secret).toBe(true);

    expect(
      command.options.find((option) => option.name === "verbose")!.default,
    ).toBe(true);
  });

  test("marks hidden and deprecated commands and omits hidden from listings", () => {
    const app = describeApp(config);
    const hidden = app.commands.find((command) => command.name === "secret-cmd")!;
    const deprecated = app.commands.find((command) => command.name === "old")!;

    expect(hidden.hidden).toBe(true);
    expect(deprecated.deprecated).toBe("use noop");
    expect(deprecated.hidden).toBe(false);
    expect(listCommands(app).map((command) => command.name)).not.toContain(
      "secret-cmd",
    );
    expect(listCommands(app).map((command) => command.name)).toContain("old");
  });

  test("is JSON-safe and carries no handler references", () => {
    const app = describeApp(config);

    expect(JSON.parse(JSON.stringify(app))).toEqual(app);
    expect(app.commands[0]).not.toHaveProperty("handler");
    expect(app.commands[0]).not.toHaveProperty("validate");
  });

  test("marks an unknown value type as not runnable", () => {
    const broken = {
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
    } as unknown as CliConfig;

    const command = describeApp(broken).commands[0]!;

    expect(command.runnable).toBe(false);
    expect(command.reason).toContain("date");
    expect(command.invocation).toBe("decli run demo weird");
  });

  test("rejects a true boolean default without a long name", () => {
    const broken = {
      specVersion: 1,
      name: "demo",
      commands: {
        weird: {
          description: "Unsupported boolean",
          handler: "./handlers.ts#run",
          options: [
            {
              name: "flag",
              short: "f",
              type: "boolean",
              description: "Flag",
              default: true,
            },
          ],
        },
      },
    } as unknown as CliConfig;

    const command = describeApp(broken).commands[0]!;

    expect(command.runnable).toBe(false);
    expect(command.reason).toContain("boolean");
  });
});
