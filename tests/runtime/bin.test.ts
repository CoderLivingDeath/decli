import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const fixtures = join(root, "tests", "fixtures", "runtime");

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runBin(...args: string[]): CliResult {
  const result = Bun.spawnSync({
    cmd: [process.execPath, join(root, "apps", "client", "src", "bin", "decli.ts"), ...args],
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env },
  });

  const decoder = new TextDecoder();

  return {
    code: result.exitCode ?? -1,
    stdout: decoder.decode(result.stdout),
    stderr: decoder.decode(result.stderr),
  };
}

describe("decli <config> <command>", () => {
  test("executes a command and writes to stdout", () => {
    const result = runBin(join(fixtures, "cli.json"), "greet", "World");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("Hello World\n");
    expect(result.stderr).toBe("");
  });

  test("supports short and long options", () => {
    const result = runBin(
      join(fixtures, "cli.json"),
      "greet",
      "World",
      "--times",
      "2",
      "-s",
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("HELLO WORLD\nHELLO WORLD\n");
  });

  test("supports variadic arguments and aliases", () => {
    const result = runBin(join(fixtures, "cli.json"), "hi", "World", "and", "friends");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("Hello World and friends\n");
  });

  test("propagates the handler exit code", () => {
    const result = runBin(join(fixtures, "cli.json"), "check-env");

    expect(result.code).toBe(3);
  });

  test("runner help does not need a config", () => {
    const result = runBin("--help");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("decli");
    expect(result.stdout).toContain("decli <config> <command>");
  });

  test("runner version", () => {
    const result = runBin("--version");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("decli 0.1.0\n");
  });

  test("reports a missing config", () => {
    const result = runBin(join(fixtures, "nope.json"), "greet", "World");

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("cannot load config");
  });
});
