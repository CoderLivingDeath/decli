import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detectFormat } from "../config/formats";
import type { CliConfig } from "../config/schema";
import { SpecError } from "../runtime/errors";
import { splitHandlerRef } from "../runtime/handlers";

export interface EntryOptions {
  config: CliConfig;
  configPath: string;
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

  lines.push(
    `import { runEmbedded, StaticHandlerRegistry } from ${JSON.stringify(runtime)};`,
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

  const format = detectFormat(options.configPath);

  if (format === "typescript") {
    lines.push(
      `import * as configModule from ${JSON.stringify(toImportPath(options.configPath))};`,
    );
    lines.push("const config = configModule.default ?? configModule.config;");
  } else {
    lines.push(`const config = ${JSON.stringify(options.config)};`);
  }

  lines.push(
    "",
    "const handlers = new StaticHandlerRegistry(new Map([",
    ...handlerEntries,
    "]));",
    "",
    "process.exitCode = await runEmbedded({",
    "  config,",
    "  handlers,",
    "  argv: process.argv.slice(2),",
    "});",
    "",
  );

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
