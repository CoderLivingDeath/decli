import { describe, expect, test } from "bun:test";
import { validateConfig } from "@decli/core";

type Command = Record<string, unknown>;

const command = (overrides: Command = {}): Command => ({
  description: "Run the command",
  handler: "./handlers/go.ts#run",
  ...overrides,
});

const config = (commands: Record<string, Command>): unknown => ({
  specVersion: 1,
  name: "test-cli",
  commands,
});

interface InvalidCase {
  name: string;
  config: unknown;
  path?: string;
  message: string;
}

const invalidCases: InvalidCase[] = [
  {
    name: "required + default",
    config: config({
      go: command({
        args: [
          {
            name: "count",
            type: "int",
            description: "How many",
            required: true,
            default: 1,
          },
        ],
      }),
    }),
    path: "commands.go.args[0].default",
    message: "`default` must not be set together with `required: true`",
  },
  {
    name: "variadic argument is not last",
    config: config({
      go: command({
        args: [
          { name: "a", type: "string", description: "A", variadic: true },
          { name: "b", type: "string", description: "B" },
        ],
      }),
    }),
    path: "commands.go.args[0].variadic",
    message: "variadic argument must be the last one",
  },
  {
    name: "required argument after optional",
    config: config({
      go: command({
        args: [
          { name: "a", type: "string", description: "A" },
          { name: "b", type: "string", description: "B", required: true },
        ],
      }),
    }),
    path: "commands.go.args[1].required",
    message: "required argument cannot follow an optional argument",
  },
  {
    name: "duplicate argument names",
    config: config({
      go: command({
        args: [
          { name: "a", type: "string", description: "A" },
          { name: "a", type: "string", description: "A again" },
        ],
      }),
    }),
    path: "commands.go.args[1].name",
    message: 'duplicate argument name "a"',
  },
  {
    name: "duplicate short flags",
    config: config({
      go: command({
        options: [
          { name: "one", short: "o", type: "string", description: "One" },
          { name: "two", short: "o", type: "string", description: "Two" },
        ],
      }),
    }),
    path: "commands.go.options[1].short",
    message: 'duplicate short flag "-o"',
  },
  {
    name: "reserved short flag",
    config: config({
      go: command({
        options: [
          { name: "host", short: "h", type: "string", description: "Host" },
        ],
      }),
    }),
    path: "commands.go.options[0].short",
    message: '"-h" is reserved',
  },
  {
    name: "reserved long flag",
    config: config({
      go: command({
        options: [
          {
            name: "preview",
            long: "dry-run",
            type: "boolean",
            description: "Preview",
          },
        ],
      }),
    }),
    path: "commands.go.options[0].long",
    message: '"--dry-run" is reserved',
  },
  {
    name: "boolean repeatable option",
    config: config({
      go: command({
        options: [
          {
            name: "loud",
            long: "loud",
            type: "boolean",
            description: "Loud",
            repeatable: true,
          },
        ],
      }),
    }),
    path: "commands.go.options[0].repeatable",
    message: "boolean options cannot be repeatable",
  },
  {
    name: "repeatable default is not an array",
    config: config({
      go: command({
        options: [
          {
            name: "define",
            long: "define",
            type: "string",
            description: "Define",
            repeatable: true,
            default: "a",
          },
        ],
      }),
    }),
    path: "commands.go.options[0].default",
    message: "repeatable option default must be an array",
  },
  {
    name: "choices do not match the type",
    config: config({
      go: command({
        options: [
          {
            name: "level",
            long: "level",
            type: "int",
            description: "Level",
            choices: ["low"],
          },
        ],
      }),
    }),
    path: "commands.go.options[0].choices[0]",
    message: "choice must be of type int",
  },
  {
    name: "alias collision",
    config: config({
      a: command({ aliases: ["x"] }),
      b: command({ aliases: ["x"] }),
    }),
    path: "commands.b.aliases[0]",
    message: 'alias "x" collides',
  },
  {
    name: "alias collides with a command name",
    config: config({ go: command({ aliases: ["help"] }) }),
    path: "commands.go.aliases[0]",
    message: '"help" is a reserved command name',
  },
  {
    name: "reserved command name",
    config: config({ help: command() }),
    path: "commands.help",
    message: "reserved command name",
  },
  {
    name: "empty command list",
    config: { specVersion: 1, name: "test-cli", commands: {} },
    path: "commands",
    message: "at least one command is required",
  },
  {
    name: "unknown key (typo)",
    config: config({ go: command({ descriptoin: "typo" }) }),
    message: 'Unrecognized key: "descriptoin"',
  },
  {
    name: "handler is not a module reference",
    config: config({ go: command({ handler: "handlers/go.ts#run" }) }),
    path: "commands.go.handler",
    message: "expected a relative module reference",
  },
  {
    name: "short flag with a dash",
    config: config({
      go: command({
        options: [
          { name: "host", short: "-h", type: "string", description: "Host" },
        ],
      }),
    }),
    path: "commands.go.options[0].short",
    message: "short flag must be a single character",
  },
  {
    name: "esm bundle with .cjs output",
    config: {
      ...(config({ go: command() }) as Record<string, unknown>),
      bundle: { output: "dist/cli.cjs", format: "esm" },
    },
    path: "bundle.output",
    message: 'esm bundle output cannot use the ".cjs" extension',
  },
  {
    name: "unsupported specVersion",
    config: { ...(config({ go: command() }) as Record<string, unknown>), specVersion: 2 },
    path: "specVersion",
    message: "Invalid input",
  },
  {
    name: "command with both handler and subcommands",
    config: config({
      group: {
        description: "Group",
        handler: "./h.ts#run",
        commands: { leaf: command() },
      },
    }),
    message: "cannot have both `handler` and `commands`",
  },
  {
    name: "leaf command without handler",
    config: config({ leaf: { description: "Leaf" } }),
    message: "must have either `handler` or `commands`",
  },
  {
    name: "group command with options",
    config: config({
      group: {
        description: "Group",
        commands: { leaf: command() },
        options: [
          { name: "x", long: "x", type: "string", description: "X" },
        ],
      },
    }),
    message: "group command cannot have `options`",
  },
  {
    name: "group with an empty subcommand list",
    config: config({ group: { description: "Group", commands: {} } }),
    path: "commands.group.commands",
    message: "at least one command is required",
  },
  {
    name: "nested alias collision",
    config: config({
      group: {
        description: "Group",
        commands: {
          a: command({ aliases: ["x"] }),
          b: command({ aliases: ["x"] }),
        },
      },
    }),
    path: "commands.group.commands.b.aliases[0]",
    message: 'alias "x" collides',
  },
];

describe("invalid configurations", () => {
  for (const invalidCase of invalidCases) {
    test(`rejects ${invalidCase.name}`, () => {
      const result = validateConfig(invalidCase.config);

      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }

      if (invalidCase.path !== undefined) {
        expect(result.issues.map((issue) => issue.path)).toContain(invalidCase.path);
      }

      expect(result.issues.map((issue) => issue.message).join("\n")).toContain(
        invalidCase.message,
      );
    });
  }
});

describe("storage configuration", () => {
  const storageConfig = (storages: Record<string, unknown>): unknown => ({
    specVersion: 1,
    name: "storage-cli",
    commands: {
      go: { description: "Go", handler: "./handlers/go.ts#run" },
    },
    storages,
  });

  test("accepts all storage types", () => {
    const result = validateConfig(
      storageConfig({
        configFile: {
          type: "config",
          format: "yaml",
          base: "app",
          path: "config.yml",
          required: true,
          create: "never",
          cleanup: "never",
        },
        envFile: {
          type: "env",
          path: ".env",
          requiredKeys: ["TOKEN"],
        },
        logs: {
          type: "log",
          path: "logs/app.log",
          format: "jsonl",
          sink: true,
        },
        scratch: {
          type: "temp",
          kind: "dir",
          prefix: "test-",
        },
        custom: {
          type: "custom",
          kind: "file",
          path: "cache.json",
          format: "json",
          create: "onAccess",
        },
      }),
    );

    expect(result.ok).toBe(true);
  });

  test("rejects a non-temp storage without a path", () => {
    const result = validateConfig(
      storageConfig({
        scratch: { type: "temp", base: "app", kind: "dir" },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toContain(
      "storages.scratch.path",
    );
  });

  test("rejects a directory custom storage with a format", () => {
    const result = validateConfig(
      storageConfig({
        cache: { type: "custom", kind: "dir", path: "cache", format: "json" },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toContain(
      "storages.cache.format",
    );
  });

  test("rejects unknown storage fields", () => {
    const result = validateConfig(
      storageConfig({
        data: {
          type: "config",
          path: "data.json",
          format: "json",
          unknown: true,
        },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(
      result.issues.map((issue) => issue.message).join("\n").toLowerCase(),
    ).toContain("unrecognized key");
  });

  test("applies type-specific storage defaults", () => {
    const result = validateConfig(
      storageConfig({
        scratch: { type: "temp" },
        logs: { type: "log", path: "app.log" },
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const scratch = result.config.storages?.scratch as unknown as Record<string, unknown>;
    const logs = result.config.storages?.logs as unknown as Record<string, unknown>;

    expect(scratch.create).toBe("onRun");
    expect(scratch.cleanup).toBe("always");
    expect(scratch.kind).toBe("dir");
    expect(logs.create).toBe("onLoad");
    expect(logs.format).toBe("text");
    expect(logs.level).toBe("info");
    expect(logs.sink).toBe(false);
  });

  test("rejects initial data for a temp directory", () => {
    const result = validateConfig(
      storageConfig({
        scratch: { type: "temp", kind: "dir", initial: {} },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toContain(
      "storages.scratch.initial",
    );
  });

  test("rejects initial data for a custom directory", () => {
    const result = validateConfig(
      storageConfig({
        cache: { type: "custom", kind: "dir", path: "cache", initial: "x" },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toContain(
      "storages.cache.initial",
    );
  });

  test("rejects an invalid log level", () => {
    const result = validateConfig(
      storageConfig({
        logs: { type: "log", path: "app.log", level: "trace" },
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toContain(
      "storages.logs.level",
    );
  });
});

describe("valid configurations", () => {
  test("minimal config", () => {
    expect(validateConfig(config({ go: command() })).ok).toBe(true);
  });

  test("option with only a long flag", () => {
    const result = validateConfig(
      config({
        go: command({
          options: [
            { name: "loud", long: "loud", type: "boolean", description: "Loud" },
          ],
        }),
      }),
    );

    expect(result.ok).toBe(true);
  });

  test("variadic argument in the last position", () => {
    const result = validateConfig(
      config({
        go: command({
          args: [
            { name: "first", type: "string", description: "First" },
            { name: "rest", type: "string", description: "Rest", variadic: true },
          ],
        }),
      }),
    );

    expect(result.ok).toBe(true);
  });

  test("handler functions are accepted (TS config)", () => {
    const result = validateConfig(
      config({
        go: command({
          handler: (_context: unknown) => undefined,
          validate: (_context: unknown) => undefined,
        }),
      }),
    );

    expect(result.ok).toBe(true);
  });

  test("value validators accept references and functions", () => {
    const result = validateConfig(
      config({
        go: command({
          args: [
            {
              name: "name",
              type: "string",
              description: "Name",
              validate: "./handlers/check.ts#name",
            },
            {
              name: "count",
              type: "int",
              description: "Count",
              validate: (_value: unknown) => undefined,
            },
          ],
          options: [
            {
              name: "tag",
              long: "tag",
              type: "string",
              description: "Tag",
              validate: "./handlers/check.ts#tag",
            },
          ],
        }),
      }),
    );

    expect(result.ok).toBe(true);
  });

  test("$comment is allowed and ignored", () => {
    const result = validateConfig({
      ...(config({ go: command() }) as Record<string, unknown>),
      $comment: "note for the author",
    });

    expect(result.ok).toBe(true);
  });

  test("nested commands are accepted", () => {
    const result = validateConfig(
      config({
        db: {
          description: "Database tools",
          aliases: ["data"],
          commands: {
            migrate: command(),
            seed: { description: "Seed", handler: "./h.ts#seed" },
          },
        },
        ping: command(),
      }),
    );

    expect(result.ok).toBe(true);
  });
});
