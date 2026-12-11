import { dirname, extname, resolve } from "node:path";
import type { BundleSpec, CliConfig } from "@decli/schema";
import { SpecError } from "../runtime/errors";

export type BundleFormat = "esm" | "cjs";
export type BundlePlatform = "node" | "bun" | "deno" | "neutral";
export type SupportedAssetLoader =
  | "text"
  | "json"
  | "file"
  | "dataurl"
  | "base64";
export type BundleSourcemap = "none" | "inline" | "external";
export type LegalComments = "none" | "inline" | "eof";

export interface ResolvedBundleConfig {
  output: string;
  format: BundleFormat;
  platform: BundlePlatform;
  minify: boolean;
  sourcemap: BundleSourcemap;
  embedSpec: boolean;
  legalComments: LegalComments;
  external: string[];
  define: Record<string, string>;
  loader: Record<string, SupportedAssetLoader>;
  include: string[];
  target?: string;
}

export function resolveBundleConfig(
  config: CliConfig,
  configPath: string,
  overrides: { minify?: boolean; sourcemap?: boolean } = {},
): ResolvedBundleConfig {
  const bundle: Partial<BundleSpec> = config.bundle ?? {};
  const output = resolve(dirname(configPath), bundle.output ?? `./dist/${config.name}.bundle.js`);
  const format = bundle.format ?? "esm";
  const outputExtension = extname(output).toLowerCase();

  if (format === "esm" && ![".js", ".mjs"].includes(outputExtension)) {
    throw new SpecError('esm bundle output must end with ".js" or ".mjs"');
  }

  if (format === "cjs" && ![".js", ".cjs"].includes(outputExtension)) {
    throw new SpecError('cjs bundle output must end with ".js" or ".cjs"');
  }

  return {
    output,
    format,
    platform: bundle.platform ?? "node",
    minify: overrides.minify ?? bundle.minify ?? true,
    sourcemap: resolveSourcemap(bundle.sourcemap, overrides.sourcemap),
    embedSpec: bundle.embedSpec ?? true,
    legalComments: bundle.legalComments ?? "none",
    external: bundle.external ?? [],
    define: bundle.define ?? {},
    loader: resolveAssets(bundle.assets ?? {}),
    include: bundle.include ?? [],
    target: bundle.target,
  };
}

function resolveSourcemap(
  configured: BundleSpec["sourcemap"],
  override: boolean | undefined,
): BundleSourcemap {
  if (override === false) {
    return "none";
  }

  if (override === true) {
    return "inline";
  }

  switch (configured) {
    case undefined:
    case false:
      return "none";
    case true:
    case "inline":
      return "inline";
    case "external":
      return "external";
  }
}

function resolveAssets(
  assets: NonNullable<BundleSpec["assets"]>,
): Record<string, SupportedAssetLoader> {
  const loader: Record<string, SupportedAssetLoader> = {};

  for (const [extension, assetLoader] of Object.entries(assets)) {
    const normalized = extension.startsWith(".") ? extension : `.${extension}`;
    loader[normalized] = assetLoader;
  }

  return loader;
}
