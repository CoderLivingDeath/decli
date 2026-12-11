import { existsSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detectFormat } from "@decli/schema";
import type { CliConfig } from "@decli/schema";
import { SpecError } from "../runtime/errors";
import { splitHandlerRef } from "../runtime/handlers";

export interface EntryOptions {
  config: CliConfig;
  configPath: string;
  outputPath: string;
  embedSpec: boolean;
  handlers: readonly string[];
  includes: readonly string[];
}

export function generateEntry(options: EntryOptions): string {
  const configDir = dirname(options.configPath);
  const lines: string[] = [];
  const handlerEntries: string[] = [];
  const includeBindings: string[] = [];
  const runtime = runtimeEntry();

  if (!existsSync(runtime)) {
    throw new SpecError(
      "decli build requires the source checkout; the compiled standalone executable cannot bundle CLIs",
    );
  }

  const runtimeImports = ["runEmbedded", "StaticHandlerRegistry"];

  if (!options.embedSpec) {
    runtimeImports.push("loadConfig", "configSchema", "toIssues");
    lines.push('import { dirname, resolve } from "node:path";');
  }

  lines.push(
    `import { ${runtimeImports.join(", ")} } from ${JSON.stringify(runtime)};`,
  );

  options.handlers.forEach((ref, index) => {
    const { file, exportName } = splitHandlerRef(ref);
    const absolute = resolve(configDir, file);

    if (!existsSync(absolute)) {
      throw new SpecError(`handler file not found: ${absolute}`);
    }

    const specifier = toImportPath(absolute);
    const binding = `handler${index}`;

    if (exportName === "default") {
      lines.push(`import ${binding} from ${JSON.stringify(specifier)};`);
    } else {
      lines.push(
        `import { ${exportName} as ${binding} } from ${JSON.stringify(specifier)};`,
      );
    }

    handlerEntries.push(`  [${JSON.stringify(ref)}, ${binding}],`);
  });

  options.includes.forEach((file, index) => {
    const binding = `included${index}`;
    lines.push(`import * as ${binding} from ${JSON.stringify(toImportPath(file))};`);
    includeBindings.push(binding);
  });

  if (includeBindings.length > 0) {
    lines.push(`void [${includeBindings.join(", ")}];`);
  }

  if (options.embedSpec) {
    const format = detectFormat(options.configPath);

    if (format === "typescript") {
      lines.push(
        `import * as configModule from ${JSON.stringify(toImportPath(options.configPath))};`,
      );
      lines.push("const config = configModule.default ?? configModule.config;");
    } else {
      lines.push(`const config = ${JSON.stringify(options.config)};`);
    }
  } else {
    const relativeConfig = toImportPath(
      relative(dirname(options.outputPath), options.configPath),
    );
    lines.push(
      `const configPath = resolve(dirname(resolve(process.argv[1] ?? ".")), ${JSON.stringify(relativeConfig)});`,
    );
  }

  lines.push(
    "",
    "const handlers = new StaticHandlerRegistry(new Map([",
    ...handlerEntries,
    "]));",
    "",
  );

  if (options.embedSpec) {
    lines.push(
      "async function main() {",
      "  process.exitCode = await runEmbedded({",
      "    config,",
      "    handlers,",
      "    argv: process.argv.slice(2),",
      "  });",
      "}",
    );
  } else {
    lines.push(
      "async function main() {",
      "  try {",
      "    const parsed = configSchema.safeParse(await loadConfig(configPath));",
      "    if (!parsed.success) {",
      "      const details = toIssues(parsed.error)",
      '        .map((issue) => "  " + (issue.path || "<root>") + ": " + issue.message)',
      '        .join("\\n");',
      '      process.stderr.write("error: invalid configuration:\\n" + details + "\\n");',
      "      process.exitCode = 2;",
      "      return;",
      "    }",
      "    process.exitCode = await runEmbedded({",
      "      config: parsed.data,",
      "      handlers,",
      "      configPath,",
      "      argv: process.argv.slice(2),",
      "    });",
      "  } catch (error) {",
      '    process.stderr.write("error: " + (error instanceof Error ? error.message : String(error)) + "\\n");',
      "    process.exitCode = 2;",
      "  }",
      "}",
    );
  }

  lines.push("", "void main();", "");

  return lines.join("\n");
}

function runtimeEntry(): string {
  return toImportPath(
    resolve(dirname(fileURLToPath(import.meta.url)), "../index.ts"),
  );
}

function toImportPath(file: string): string {
  return file.replaceAll("\\", "/");
}
