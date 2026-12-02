/**
 * Тот же CLI, что и в example.json, но конфиг написан на TypeScript.
 *
 * Запуск требует TS-загрузчика (tsx / jiti / esbuild-register):
 *   tsx cli.ts --config ./example.config.ts
 */

import {
  defineConfig,
  type JsonValue,
  type OptionValue,
} from "./config-types";

const int = (value: OptionValue, fallback: number): number =>
  typeof value === "number" ? Math.trunc(value) : fallback;

const list = (value: OptionValue): string[] =>
  Array.isArray(value) ? value.map(String) : [];

export default defineConfig({
  specVersion: 1,
  name: "example-cli",
  version: "0.1.0",
  description: "Reference CLI used to document the decli v1 format.",
  variables: {
    greeting: "Hello",
    defaultRetries: 3,
    theme: { color: true, emoji: false },
  },
  commands: {
    greet: {
      description: "Print a greeting for the given name.",
      aliases: ["hi", "hello"],
      // Обработчик — обычная функция: импорты, типы, отладка.
      handler: (ctx) => {
        const name = String(ctx.namedArgs.name ?? "");
        const words = list(ctx.namedArgs.words);
        const text = [ctx.variables.greeting, name, ...words].join(" ");
        const output = ctx.options.shout === true ? text.toUpperCase() : text;

        for (let i = 0; i < int(ctx.options.times, 1); i += 1) {
          process.stdout.write(`${output}\n`);
        }
      },
      // Валидатор команды получает разобранный RunContext.
      validate: (ctx) => {
        const name = ctx.namedArgs.name;
        if (typeof name !== "string" || name.trim() === "") {
          return "name must not be empty";
        }
        return undefined;
      },
      args: [
        {
          name: "name",
          type: "string",
          description: "Person to greet.",
          required: true,
        },
        {
          name: "words",
          type: "string",
          description: "Extra words appended after the name.",
          variadic: true,
          default: [],
        },
      ],
      options: [
        {
          name: "shout",
          short: "s",
          long: "shout",
          type: "boolean",
          description: "Print the greeting in upper case.",
          default: false,
        },
        {
          name: "times",
          short: "t",
          long: "times",
          type: "int",
          description: "How many times to repeat the greeting.",
          default: 1,
          choices: [1, 2, 3],
        },
        {
          name: "token",
          long: "token",
          type: "string",
          description: "Token passed through to the external service.",
          env: "EXAMPLE_CLI_TOKEN",
          secret: true,
        },
      ],
      examples: ["example-cli greet World", "example-cli hi World --times 3 --shout"],
    },

    build: {
      description: "Build the project from a manifest.",
      handler: async (ctx) => {
        const manifest = String(ctx.namedArgs.manifest);
        const out = String(ctx.options.out);
        const defines = list(ctx.options.define);
        const config = (ctx.options.config ?? {}) as Record<string, JsonValue>;

        ctx.log(
          "info",
          `build ${manifest} -> ${out} (${defines.length} defines, ${Object.keys(config).length} overrides)`,
        );
        return 0;
      },
      args: [
        {
          name: "manifest",
          type: "path",
          description: "Path to the manifest file.",
          default: "./manifest.json",
        },
      ],
      options: [
        {
          name: "define",
          short: "D",
          long: "define",
          type: "string",
          description: "Define a compile-time variable (repeatable).",
          repeatable: true,
        },
        {
          name: "config",
          short: "c",
          long: "config",
          type: "json",
          description: "Inline JSON configuration merged over the manifest.",
        },
        {
          name: "out",
          short: "o",
          long: "out",
          type: "path",
          description: "Output directory.",
          required: true,
        },
      ],
    },

    serve: {
      description: "Start a local preview server.",
      handler: (ctx) => {
        const port = int(ctx.options.port, 8080);
        const rate = typeof ctx.options.rate === "number" ? ctx.options.rate : 0.5;
        const host = String(ctx.options.host ?? "127.0.0.1");

        ctx.log("info", `listen http://${host}:${port} (rate ${rate}x)`);
      },
      options: [
        {
          name: "port",
          short: "p",
          long: "port",
          type: "int",
          description: "Port to listen on.",
          default: 8080,
        },
        {
          name: "rate",
          long: "rate",
          type: "float",
          description: "Simulated latency multiplier.",
          default: 0.5,
        },
        {
          name: "host",
          long: "host",
          type: "string",
          description: "Host to bind to.",
          env: "HOST",
          default: "127.0.0.1",
        },
      ],
    },
  },
  hooks: [
    {
      event: "help",
      priority: 10,
      handler: (ctx) =>
        [
          `${ctx.variables.greeting} — example-cli`,
          ctx.command ? `Usage: example-cli ${ctx.command}` : "Usage: example-cli <command>",
          ctx.error ? `Error: ${ctx.error}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
    },
    {
      event: "log",
      // Отладочные сообщения скрываются, если не включён --verbose.
      handler: (ctx) =>
        ctx.level === "debug" && !ctx.verbose ? false : undefined,
    },
    {
      event: "onError",
      handler: (ctx) => ({ message: ctx.error.message, exitCode: ctx.exitCode }),
    },
  ],
  // Сборка всех обработчиков в один минифицированный файл.
  bundle: {
    output: "./dist/example-cli.bundle.js",
    format: "esm",
    platform: "node",
    target: "node20",
    minify: true,
    sourcemap: false,
    embedSpec: true,
    legalComments: "none",
    external: ["sharp"],
    define: {
      "process.env.NODE_ENV": "\"production\"",
    },
    include: ["./handlers/plugins/**/*.ts"],
    assets: {
      ".txt": "text",
      ".json": "json",
    },
  },
});
