import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { BunPlugin } from "bun";
import { loadConfig } from "@decli/schema";
import { toIssues } from "@decli/schema";
import { configSchema } from "@decli/schema";
import { SpecError } from "../runtime/errors";
import type { Sink } from "../runtime/types";
import { collectHandlerRefs, expandIncludes } from "./collect";
import {
  resolveBundleConfig,
  type BundlePlatform,
  type BundleSourcemap,
  type LegalComments,
  type SupportedAssetLoader,
} from "./config";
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
      outputPath: bundle.output,
      embedSpec: bundle.embedSpec,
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
      target: toBuildTarget(bundle.platform),
      minify: bundle.minify,
      sourcemap: toBuildSourcemap(bundle.sourcemap),
      external: bundle.external,
      define: bundle.define,
      loader: toBuildLoader(bundle.loader),
      plugins: assetPlugins(bundle.loader),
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

    if (bundle.sourcemap === "external" && !existsSync(`${bundle.output}.map`)) {
      throw new Error(`source map was not created at ${bundle.output}.map`);
    }

    let text = await Bun.file(bundle.output).text();
    const processed = applyLegalComments(text, bundle.legalComments);

    if (processed !== text) {
      await Bun.write(bundle.output, processed);
      text = processed;
    }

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

function toBuildTarget(platform: BundlePlatform): "node" | "bun" | "browser" {
  switch (platform) {
    case "deno":
    case "neutral":
      // Bun не умеет target deno/neutral; node-совместимый ESM подходит обоим.
      return "node";
    default:
      return platform;
  }
}

function toBuildSourcemap(
  sourcemap: BundleSourcemap,
): "none" | "inline" | "linked" {
  return sourcemap === "external" ? "linked" : sourcemap;
}

function toBuildLoader(
  loader: Record<string, SupportedAssetLoader>,
): Record<string, "text" | "json" | "file"> {
  const mapped: Record<string, "text" | "json" | "file"> = {};

  for (const [extension, kind] of Object.entries(loader)) {
    if (kind === "text" || kind === "json" || kind === "file") {
      mapped[extension] = kind;
    }
  }

  return mapped;
}

/** Bun не умеет dataurl/base64-загрузчики; отдаём их значение из плагина. */
function assetPlugins(
  loader: Record<string, SupportedAssetLoader>,
): BunPlugin[] {
  const entries = Object.entries(loader).filter(
    ([, kind]) => kind === "dataurl" || kind === "base64",
  );

  if (entries.length === 0) {
    return [];
  }

  return [
    {
      name: "decli-assets",
      setup(build) {
        for (const [extension, kind] of entries) {
          build.onLoad(
            { filter: new RegExp(`${escapeRegExp(extension)}$`) },
            async (args) => {
              const file = Bun.file(args.path);
              const base64 = Buffer.from(await file.bytes()).toString("base64");
              const value =
                kind === "base64"
                  ? base64
                  : `data:${file.type || "application/octet-stream"};base64,${base64}`;

              return {
                contents: `export default ${JSON.stringify(value)};`,
                loader: "js",
              };
            },
          );
        }
      },
    },
  ];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function applyLegalComments(code: string, mode: LegalComments): string {
  if (mode === "inline") {
    return code;
  }

  const comments: string[] = [];
  const stripped = code.replace(/\/\*![\s\S]*?\*\//g, (comment) => {
    comments.push(comment);
    return " ";
  });

  if (mode === "none" || comments.length === 0) {
    return stripped;
  }

  return `${stripped.trimEnd()}\n\n${comments.join("\n")}\n`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  return `${(bytes / 1024).toFixed(1)} KB`;
}
