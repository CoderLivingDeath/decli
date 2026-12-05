import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "@decli/core";

const fixtures = fileURLToPath(new URL("../fixtures/runtime", import.meta.url));

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  config: string,
  argv: string[],
  env: Record<string, string | undefined> = {},
): Promise<RunResult> {
  let stdout = "";
  let stderr = "";

  const code = await runCli({
    configPath: join(fixtures, config),
    argv,
    env,
    stdout: { write: (chunk) => { stdout += chunk; } },
    stderr: { write: (chunk) => { stderr += chunk; } },
  });

  return { code, stdout, stderr };
}

describe("help and version", () => {
  test("renders top-level help", async () => {
    const result = await run("cli.json", ["--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: runtime-cli <command> [options]");
    expect(result.stdout).toContain("Greet somebody");
  });

  test("renders command help with arguments and options", async () => {
    const result = await run("cli.json", ["greet", "--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      "Usage: runtime-cli greet <name> [words...] [options]",
    );
    expect(result.stdout).toContain("Arguments:");
    expect(result.stdout).toContain("one of 1 | 2 | 3");
    expect(result.stdout).toContain("Examples:");
  });

  test("prints the version from the config", async () => {
    const result = await run("cli.json", ["--version"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("runtime-cli 1.0.0\n");
  });
});

describe("usage errors", () => {
  test("missing command", async () => {
    const result = await run("cli.json", []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("missing command");
    expect(result.stderr).toContain("Usage: runtime-cli <command> [options]");
  });

  test("unknown command", async () => {
    const result = await run("cli.json", ["nope"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('unknown command "nope"');
  });

  test("missing required argument", async () => {
    const result = await run("cli.json", ["greet"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("missing required argument <name>");
    expect(result.stderr).toContain("Usage: runtime-cli greet <name>");
  });

  test("invalid choice", async () => {
    const result = await run("cli.json", ["greet", "World", "--times", "9"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("expected one of 1, 2, 3");
  });

  test("unknown option", async () => {
    const result = await run("cli.json", ["greet", "World", "--nope"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unknown option '--nope'");
  });

  test("non-repeatable option used twice", async () => {
    const result = await run("cli.json", ["greet", "World", "-t", "1", "-t", "2"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("option --times can be used only once");
  });

  test("unexpected positional argument", async () => {
    const result = await run("cli.json", ["neg", "1", "2"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unexpected argument '2'");
  });

  test("validator rejects the value", async () => {
    const result = await run("cli.json", ["greet", "nobody"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("name must not be nobody");
  });
});

describe("value validators", () => {
  test("rejects an argument value and skips the handler", async () => {
    const result = await run("validation.json", ["check", "nobody"]);

    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("name must not be nobody");
    expect(result.stderr).toContain("Usage: validation-cli check <name> [count]");
  });

  test("passes the coerced value to an argument validator", async () => {
    const valid = await run("validation.json", ["check", "Alice", "5"]);
    expect(valid.code).toBe(0);

    const invalid = await run("validation.json", ["check", "Alice", "11"]);
    expect(invalid.code).toBe(2);
    expect(invalid.stderr).toContain("count must be at most 10");
  });

  test("passes a repeatable option as an array", async () => {
    const result = await run("validation.json", [
      "check",
      "Alice",
      "--tag",
      "ok",
      "--tag",
      "bad",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("tag must not be bad");
  });

  test("validates option values and defaults", async () => {
    const valid = await run("validation.json", ["check", "Alice"]);
    expect(valid.code).toBe(0);

    const explicit = await run("validation.json", [
      "check",
      "Alice",
      "--mode",
      "unsafe",
    ]);
    expect(explicit.code).toBe(2);
    expect(explicit.stderr).toContain("mode must not be unsafe");

    const fromDefault = await run("validation.json", ["default-check"]);
    expect(fromDefault.code).toBe(2);
    expect(fromDefault.stderr).toContain("mode must not be unsafe");
  });

  test("runs argument validators before option validators", async () => {
    const result = await run("validation.json", [
      "check",
      "nobody",
      "11",
      "--tag",
      "bad",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("name must not be nobody");
    expect(result.stderr).not.toContain("tag must not be bad");
  });

  test("a thrown value validator is a usage error", async () => {
    const result = await run("validation.json", ["explode", "Alice"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("validator exploded");
  });

  test("a thrown command validator is a usage error", async () => {
    const result = await run("validation.json", ["explode-command"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("command validator exploded");
  });

  test("accepts an inline validator from a TS config", async () => {
    const result = await run("inline.ts", ["checked", "bad"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("bad value");
  });
});

describe("execution", () => {
  test("runtime failure exits with 1", async () => {
    const result = await run("cli.json", ["fail"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("error: boom");
  });

  test("handler return value becomes the exit code", async () => {
    const result = await run("inline.ts", ["code"]);
    expect(result.code).toBe(5);
  });

  test("alias resolves to the command", async () => {
    const result = await run("cli.json", ["o"]);
    expect(result.code).toBe(0);
  });

  test("env fallback is applied", async () => {
    const withEnv = await run("cli.json", ["check-env"], { RUNTIME_TOKEN: "secret" });
    const withoutEnv = await run("cli.json", ["check-env"], {});

    expect(withEnv.code).toBe(0);
    expect(withoutEnv.code).toBe(3);
  });

  test("negative number is a positional argument", async () => {
    const result = await run("cli.json", ["neg", "-5"]);
    expect(result.code).toBe(0);
  });

  test("negative number after --", async () => {
    const result = await run("cli.json", ["neg", "--", "-5"]);
    expect(result.code).toBe(0);
  });
});

describe("config errors", () => {
  test("invalid configuration reports issues and exits with 2", async () => {
    const result = await run("broken-config.json", ["go"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("invalid configuration");
    expect(result.stderr).toContain("descriptoin");
  });

  test("missing export is a spec error", async () => {
    const result = await run("broken-export.json", ["go"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('export "missing" not found');
  });

  test("missing config file", async () => {
    const result = await run("does-not-exist.json", ["go"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("cannot load config");
  });
});

describe("global flags", () => {
  test("accepts -v after the command name", async () => {
    const result = await run("cli.json", ["o", "-v"]);
    expect(result.code).toBe(0);
  });

  test("accepts --verbose after the command name", async () => {
    const result = await run("cli.json", ["o", "--verbose"]);
    expect(result.code).toBe(0);
  });

  test("debug is hidden by default", async () => {
    const result = await run("logs.json", ["run"]);

    expect(result.stderr).toContain("info line");
    expect(result.stderr).toContain("warn line");
    expect(result.stderr).not.toContain("debug line");
  });

  test("-v shows debug messages", async () => {
    const result = await run("logs.json", ["run", "-v"]);

    expect(result.stderr).toContain("debug line");
    expect(result.stderr).toContain("info line");
  });

  test("-q hides info messages", async () => {
    const result = await run("logs.json", ["run", "-q"]);

    expect(result.stderr).not.toContain("info line");
    expect(result.stderr).toContain("warn line");
  });

  test("--quiet wins over --verbose", async () => {
    const result = await run("logs.json", ["run", "-v", "-q"]);

    expect(result.stderr).not.toContain("debug line");
    expect(result.stderr).not.toContain("info line");
    expect(result.stderr).toContain("warn line");
  });

  test("flags before the command still work", async () => {
    const result = await run("logs.json", ["-q", "run"]);

    expect(result.stderr).not.toContain("info line");
  });

  test("global flags are rejected after --", async () => {
    const result = await run("logs.json", ["run", "--", "-v"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unexpected argument '-v'");
  });
});

describe("nested commands", () => {
  test("runs a leaf subcommand", async () => {
    const result = await run("nested.json", ["db", "migrate", "--to", "2"]);
    expect(result.code).toBe(0);
  });

  test("aliases work at group level", async () => {
    const result = await run("nested.json", ["data", "migrate", "--to", "2"]);
    expect(result.code).toBe(0);
  });

  test("group without a subcommand is a usage error", async () => {
    const result = await run("nested.json", ["db"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('missing subcommand for "db"');
    expect(result.stderr).toContain("Usage: nested-cli db <command> [options]");
  });

  test("unknown subcommand", async () => {
    const result = await run("nested.json", ["db", "nope"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('unknown subcommand "nope" for "db"');
  });

  test("group help lists subcommands", async () => {
    const result = await run("nested.json", ["db", "--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: nested-cli db <command> [options]");
    expect(result.stdout).toContain("migrate");
    expect(result.stdout).toContain("seed");
  });

  test("leaf help under a group", async () => {
    const result = await run("nested.json", ["db", "migrate", "--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: nested-cli db migrate [options]");
    expect(result.stdout).toContain("--to");
  });

  test("global flags between group tokens", async () => {
    const result = await run("nested.json", ["db", "-v", "migrate", "--to", "2"]);
    expect(result.code).toBe(0);
  });

  test("extra argument on a leaf", async () => {
    const result = await run("nested.json", ["db", "migrate", "extra"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unexpected argument 'extra'");
  });

  test("top-level help lists groups", async () => {
    const result = await run("nested.json", ["--help"]);

    expect(result.stdout).toContain("db");
    expect(result.stdout).toContain("Database tools");
  });

  test("version works after a group", async () => {
    const result = await run("nested.json", ["db", "--version"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("nested-cli 1.0.0\n");
  });
});

describe("hooks", () => {
  test("help hook replaces the built-in renderer", async () => {
    const result = await run("hooks.json", ["--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("CUSTOM HELP\n");
  });

  test("onError hook overrides message and exit code", async () => {
    const result = await run("hooks.json", ["boom"]);

    expect(result.code).toBe(7);
    expect(result.stderr).toContain("error: custom failure");
  });

  test("log hook suppresses info messages", async () => {
    const result = await run("hooks.json", ["ping"]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
  });
});
