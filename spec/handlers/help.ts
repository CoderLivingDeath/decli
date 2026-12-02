import type { Context } from "../../src/runtime/types";

export function render(ctx: Context & { command?: string }): string {
  const commands = [
    "Commands:",
    "  greet  Print a greeting",
    "  build  Build the project",
    "  serve  Start a preview server",
  ];

  if (ctx.command === "greet") {
    return [
      "Usage: example-cli greet <name> [words...] [options]",
      "",
      "Print a greeting for the given name.",
      "",
      "Options:",
      "  -s, --shout          Upper case",
      "  -t, --times <int>    Repeat count, one of 1 | 2 | 3",
      "      --token <string> Token [env: EXAMPLE_CLI_TOKEN]",
    ].join("\n");
  }

  return ["example-cli", "", ...commands].join("\n");
}
