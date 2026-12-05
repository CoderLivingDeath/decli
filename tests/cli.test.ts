import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const specDir = join(root, "spec");
const fixturesDir = join(root, "tests", "fixtures");

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function runValidator(...args: string[]): RunResult {
  const result = Bun.spawnSync({
    cmd: [process.execPath, join(root, "packages/core/src/validate.ts"), ...args],
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });

  const decoder = new TextDecoder();

  return {
    exitCode: result.exitCode ?? -1,
    stdout: decoder.decode(result.stdout),
    stderr: decoder.decode(result.stderr),
  };
}

describe("validate CLI", () => {
  test("accepts all four syntaxes", () => {
    const result = runValidator(
      join(specDir, "example.json"),
      join(specDir, "example.toml"),
      join(specDir, "example.yaml"),
      join(specDir, "example.config.ts"),
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("4/4 valid");
  });

  test("rejects an invalid config and points to the field", () => {
    const result = runValidator(join(fixturesDir, "invalid", "reserved-flag.json"));

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("FAIL");
    expect(result.stdout).toContain("commands.go.options[0].short");
    expect(result.stdout).toContain("reserved");
  });

  test("--json prints a machine-readable report", () => {
    const result = runValidator(
      "--json",
      join(fixturesDir, "invalid", "required-default.json"),
    );

    expect(result.exitCode).toBe(1);

    const report = JSON.parse(result.stdout) as {
      ok: boolean;
      files: Array<{ valid: boolean; issues: Array<{ path: string }> }>;
    };

    expect(report.ok).toBe(false);
    expect(report.files[0]?.valid).toBe(false);
    expect(report.files[0]?.issues[0]?.path).toBe("commands.go.args[0].default");
  });

  test("no arguments prints usage and exits with 2", () => {
    const result = runValidator();

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Usage:");
  });

  test("unknown option exits with 2", () => {
    const result = runValidator("--nope");

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("unknown option");
  });

  test("missing file is reported as invalid", () => {
    const result = runValidator(join(fixturesDir, "does-not-exist.json"));

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("FAIL");
  });

  test("reports mixed results and exits with 1", () => {
    const result = runValidator(
      join(fixturesDir, "valid", "minimal.json"),
      join(fixturesDir, "invalid", "alias-collision.json"),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("1/2 valid");
  });

  test("--storages checks existing storage content without creating files", () => {
    const storageDir = join(fixturesDir, "storage");
    const result = runValidator("--storages", join(storageDir, "valid.json"));

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("1/1 valid");
    expect(result.stdout).toContain("storages: 2/3 checked");
    expect(result.stdout).not.toContain("logs/app.log:");
  });

  test("--storages reports invalid storage content", () => {
    const result = runValidator(
      "--storages",
      join(fixturesDir, "storage", "invalid.json"),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("FAIL");
    expect(result.stdout).toContain("cannot parse");
  });

  test("--storages reports a missing required storage", () => {
    const result = runValidator(
      "--storages",
      join(fixturesDir, "storage", "missing.json"),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("FAIL");
    expect(result.stdout).toContain("does not exist");
  });

  test("--storages reports missing env keys", () => {
    const result = runValidator(
      "--storages",
      join(fixturesDir, "storage", "env-missing.json"),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("FAIL");
    expect(result.stdout).toContain('missing required env key "MISSING"');
  });

  test("--json includes storage reports", () => {
    const result = runValidator(
      "--json",
      "--storages",
      join(fixturesDir, "storage", "valid.json"),
    );

    expect(result.exitCode).toBe(0);

    const report = JSON.parse(result.stdout) as {
      files: Array<{ storages?: Array<{ name: string; checked: boolean }> }>;
    };

    const storages = report.files[0]?.storages ?? [];
    expect(storages.map((storage) => storage.name)).toEqual([
      "data",
      "envFile",
      "logs",
    ]);
    expect(storages.find((storage) => storage.name === "logs")?.checked).toBe(
      false,
    );
  });
});
