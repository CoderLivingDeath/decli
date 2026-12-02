#!/usr/bin/env bun
import { dirname, resolve } from "node:path";
import { detectFormat, loadConfig } from "./config/formats";
import { toIssues, type ValidationIssue } from "./config/issues";
import { configSchema, type CliConfig } from "./config/schema";
import { HandlerRegistry } from "./runtime/handlers";
import type { Context } from "./runtime/types";
import {
  StorageRegistry,
  type StorageValidationEntry,
} from "./storage/registry";

interface FileReport {
  file: string;
  format: string | null;
  valid: boolean;
  issues: ValidationIssue[];
  storages?: StorageValidationEntry[];
}

const USAGE = `Usage: bun src/validate.ts [--json] [--storages] <config...>

Validates decli configuration files in JSON, TOML, YAML or TypeScript.

Supported extensions:
  .json, .toml, .yaml/.yml, .ts/.mts/.cts/.js/.mjs/.cjs

Options:
  --json        print the report as JSON (for CI)
  --storages    also validate declared storages (read-only, no creation)
  -h, --help    show this help

Exit codes:
  0  all configs are valid
  1  at least one config is invalid
  2  usage error
`;

async function checkFile(file: string, checkStorages: boolean): Promise<FileReport> {
  const format = detectFormat(file) ?? null;

  try {
    const raw = await loadConfig(file);
    const result = configSchema.safeParse(raw);

    if (result.success) {
      const storages = checkStorages
        ? await validateStorages(file, result.data)
        : undefined;
      const storageIssues = storages?.flatMap((storage) => storage.issues) ?? [];

      return {
        file,
        format,
        valid: storageIssues.length === 0,
        issues: [],
        ...(storages === undefined ? {} : { storages }),
      };
    }

    return { file, format, valid: false, issues: toIssues(result.error) };
  } catch (error) {
    return {
      file,
      format,
      valid: false,
      issues: [
        {
          path: "",
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}

async function validateStorages(
  file: string,
  config: CliConfig,
): Promise<StorageValidationEntry[]> {
  const configPath = resolve(file);
  const handlerRegistry = new HandlerRegistry(dirname(configPath));
  const cwd = process.cwd();
  const registry = new StorageRegistry(config, {
    configPath,
    cwd,
    handlerRegistry,
  });
  const context: Context = {
    command: "",
    variables: config.variables ?? {},
    cwd,
    specPath: configPath,
    verbose: false,
    quiet: false,
    storages: registry.record(),
    log: (level, message) => console.error(`${level}: ${message}`),
  };

  registry.setContext(context);
  return registry.validateAll();
}

function printReport(reports: FileReport[]): void {
  for (const report of reports) {
    const mark = report.valid ? "OK  " : "FAIL";
    const format = report.format === null ? "" : ` [${report.format}]`;
    console.log(`${mark} ${report.file}${format}`);

    for (const issue of report.issues) {
      const location = issue.path === "" ? "<root>" : issue.path;
      console.log(`     ${location}: ${issue.message}`);
    }

    for (const storage of report.storages ?? []) {
      if (!storage.checked) {
        continue;
      }

      if (storage.issues.length === 0) {
        continue;
      }

      console.log(`     storage ${storage.name} (${storage.path}):`);

      for (const issue of storage.issues) {
        const location = issue.path === "" ? "<root>" : issue.path;
        console.log(`       ${location}: ${issue.message}`);
      }
    }

    if (report.storages !== undefined) {
      const checked = report.storages.filter((storage) => storage.checked).length;
      console.log(`     storages: ${checked}/${report.storages.length} checked`);
    }
  }

  const valid = reports.filter((report) => report.valid).length;
  console.log(`\n${valid}/${reports.length} valid`);
}

async function main(argv: string[]): Promise<number> {
  const files: string[] = [];
  let asJson = false;
  let checkStorages = false;

  for (const arg of argv) {
    if (arg === "--json") {
      asJson = true;
    } else if (arg === "--storages") {
      checkStorages = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(USAGE);
      return 0;
    } else if (arg.startsWith("-")) {
      console.error(`unknown option: ${arg}\n`);
      console.error(USAGE);
      return 2;
    } else {
      files.push(arg);
    }
  }

  if (files.length === 0) {
    console.error(USAGE);
    return 2;
  }

  const reports: FileReport[] = [];
  for (const file of files) {
    reports.push(await checkFile(file, checkStorages));
  }

  if (asJson) {
    console.log(
      JSON.stringify(
        { ok: reports.every((report) => report.valid), files: reports },
        null,
        2,
      ),
    );
  } else {
    printReport(reports);
  }

  return reports.every((report) => report.valid) ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
