import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, runProgram } from "@decli/core";

const fixtures = fileURLToPath(new URL("../fixtures/runtime", import.meta.url));

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  argv: string[],
  env: Record<string, string | undefined> = {},
  locale?: "en" | "ru",
): Promise<RunResult> {
  let stdout = "";
  let stderr = "";

  const code = await runCli({
    configPath: join(fixtures, "cli.json"),
    argv,
    env,
    ...(locale === undefined ? {} : { locale }),
    stdout: { write: (chunk) => { stdout += chunk; } },
    stderr: { write: (chunk) => { stderr += chunk; } },
  });

  return { code, stdout, stderr };
}

describe("i18n", () => {
  test("ru is selected from DECLI_LANG", async () => {
    const result = await run(["--help"], { DECLI_LANG: "ru" });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Использование: runtime-cli <command> [options]");
    expect(result.stdout).toContain("Команды:");
    expect(result.stdout).toContain("Показать справку");
  });

  test("ru is selected from LANG with a region", async () => {
    const result = await run(["--help"], { LANG: "ru_RU.UTF-8" });

    expect(result.stdout).toContain("Использование:");
  });

  test("command help and argument notes are translated", async () => {
    const result = await run(["greet", "--help"], { DECLI_LANG: "ru" });

    expect(result.stdout).toContain("Аргументы:");
    expect(result.stdout).toContain("обязательно");
    expect(result.stdout).toContain("по умолчанию: 1");
    expect(result.stdout).toContain("одно из 1 | 2 | 3");
  });

  test("runtime errors are translated", async () => {
    const missing = await run(["greet"], { DECLI_LANG: "ru" });
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("отсутствует обязательный аргумент <name>");
    expect(missing.stderr).toContain("Использование:");

    const unknown = await run(["nope"], { DECLI_LANG: "ru" });
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain('неизвестная команда "nope"');

    const option = await run(["greet", "World", "--nope"], { DECLI_LANG: "ru" });
    expect(option.code).toBe(2);
    expect(option.stderr).toContain("неизвестная опция '--nope'");
  });

  test("explicit locale overrides the environment", async () => {
    const result = await run(["--help"], { DECLI_LANG: "ru" }, "en");

    expect(result.stdout).toContain("Usage:");
    expect(result.stdout).not.toContain("Использование:");
  });

  test("defaults to English", async () => {
    const result = await run(["--help"], {});

    expect(result.stdout).toContain("Usage:");
    expect(result.stdout).toContain("Show help");
  });

  test("runner help follows the locale", async () => {
    let stdout = "";

    const code = await runProgram(["--help"], {
      env: { DECLI_LANG: "ru" },
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: () => {} },
    });

    expect(code).toBe(0);
    expect(stdout).toContain("Форматы конфига:");
    expect(stdout).toContain("Показать версию");
  });
});