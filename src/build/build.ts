import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../config/formats";
import { toIssues } from "../config/issues";
import { configSchema } from "../config/schema";
import { SpecError } from "../runtime/errors";
import type { Sink } from "../runtime/types";
import { collectHandlerRefs, expandIncludes } from "./collect";
import { resolveBundleConfig } from "./config";
import { generateEntry } from "./entry";

export interface BuildOptions {
  configPath: string;
  cwd?: string;
  minify?: boolean;
  sourcemap?: boolean;
  stdout?: Sink;
  stderr?: Sink;
}

export async function buildBundle(options: BuildOptions): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const configPath = resolve(cwd, options.configPath);

  try {
    const raw = await loadConfig(configPath);
    const parsed = configSchema.safeParse(raw);

    if (!parsed.success) {
      const details = toIssues(parsed.error)
        .map((issue) => `  ${issue.path || "<root>"}: ${issue.message}`)
        .join("\n");
      throw new SpecError(`invalid configuration:\n${details}`);
    }

    const bundle = resolveBundleConfig(parsed.data, configPath, {
      minify: options.minify,
      sourcemap: options.sourcemap,
    });
    const handlers = collectHandlerRefs(parsed.data);
    const includes = await expandIncludes(
      bundle.include,
      dirname(configPath),
    );
    const entryPath = resolve(
      dirname(configPath),
      `.decli-build-entry-${randomUUID()}.ts`,
    );
    const entry = generateEntry({
      config: parsed.data,
      configPath,
      handlers,
      includes,
    });

    await mkdir(dirname(bundle.output), { recursive: true });

    const result = await Bun.build({
      entrypoints: [entryPath],
      files: { [entryPath]: entry },
      outdir: dirname(bundle.output),
      naming: basename(bundle.output),
      format: bundle.format,
      target: bundle.platform,
      minify: bundle.minify,
      sourcemap: bundle.sourcemap,
      external: bundle.external,
      define: bundle.define,
      loader: bundle.loader,
      splitting: false,
      throw: false,
    });

    if (!result.success) {
      const details = result.logs
        .map((log) => `${log.level}: ${log.message}`)
        .join("\n");
      throw new Error(
        details.length === 0 ? "bundle build failed" : `bundle build failed:\n${details}`,
      );
    }

    if (!existsSync(bundle.output)) {
      throw new Error(`bundle output was not created at ${bundle.output}`);
    }

    const text = await Bun.file(bundle.output).text();
    const rawSize = Buffer.byteLength(text);
    const gzipSize = Bun.gzipSync(text).byteLength;
    const displayPath = relative(cwd, bundle.output) || bundle.output;

    stdout.write(
      `built ${displayPath}\n` +
        `raw: ${formatBytes(rawSize)}\n` +
        `gzip: ${formatBytes(gzipSize)}\n`,
    );

    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`error: ${message}\n`);
    return 2;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  return `${(bytes / 1024).toFixed(1)} KB`;
}
