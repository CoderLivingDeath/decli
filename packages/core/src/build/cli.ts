import type { Sink } from "../runtime/types";
import { buildBundle } from "./build";

const USAGE = `Usage: decli build --config <config> [options]

Build a single-file ESM or CJS bundle.

Options:
  --config <path>   config file (required)
  --minify          enable minification (default)
  --no-minify       disable minification
  --sourcemap       emit an inline source map
  -h, --help        show this help
`;

export interface BuildCliOptions {
  cwd?: string;
  stdout?: Sink;
  stderr?: Sink;
}

export async function buildCli(
  argv: readonly string[],
  options: BuildCliOptions = {},
): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  let configPath: string | undefined;
  let minify: boolean | undefined;
  let sourcemap: boolean | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;

    if (arg === "-h" || arg === "--help") {
      stdout.write(USAGE);
      return 0;
    }

    if (arg === "--config") {
      const value = argv[index + 1];

      if (value === undefined) {
        stderr.write(`error: --config requires a value\n\n${USAGE}`);
        return 2;
      }

      configPath = value;
      index += 1;
      continue;
    }

    if (arg.startsWith("--config=")) {
      configPath = arg.slice("--config=".length);
      continue;
    }

    if (arg === "--minify") {
      minify = true;
      continue;
    }

    if (arg === "--no-minify") {
      minify = false;
      continue;
    }

    if (arg === "--sourcemap") {
      sourcemap = true;
      continue;
    }

    stderr.write(`error: unknown option '${arg}'\n\n${USAGE}`);
    return 2;
  }

  if (configPath === undefined || configPath.length === 0) {
    stderr.write(`error: --config is required\n\n${USAGE}`);
    return 2;
  }

  return buildBundle({
    configPath,
    cwd: options.cwd,
    minify,
    sourcemap,
    stdout,
    stderr,
  });
}
