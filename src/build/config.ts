import { dirname, extname, resolve } from "node:path";
import type { BundleSpec, CliConfig } from "../config/schema";
import { SpecError } from "../runtime/errors";

export type SupportedAssetLoader = "text" | "json";

export interface ResolvedBundleConfig {
  output: string;
  format: "esm";
  platform: "node" | "bun";
  minify: boolean;
  sourcemap: "none" | "inline";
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

  if (format !== "esm") {
    throw new SpecError(
      `bundle format "${format}" is not supported yet; only "esm" is implemented`,
    );
  }

  const platform = bundle.platform ?? "node";

  if (platform !== "node" && platform !== "bun") {
    throw new SpecError(
      `bundle platform "${platform}" is not supported yet; use "node" or "bun"`,
    );
  }

  if (bundle.embedSpec === false) {
    throw new SpecError(
      "bundle.embedSpec: false is not supported yet; the MVP builds self-contained bundles",
    );
  }

  if (bundle.legalComments !== undefined && bundle.legalComments !== "none") {
    throw new SpecError(
      `bundle.legalComments "${bundle.legalComments}" is not supported yet`,
    );
  }

  const sourcemap = resolveSourcemap(bundle.sourcemap, overrides.sourcemap);
  const minify = overrides.minify ?? bundle.minify ?? true;
  const loader = resolveAssets(bundle.assets ?? {});
  const outputExtension = extname(output).toLowerCase();

  if (outputExtension === ".cjs") {
    throw new SpecError('esm bundle output cannot use the ".cjs" extension');
  }

  if (![".js", ".mjs"].includes(outputExtension)) {
    throw new SpecError('bundle output must end with ".js" or ".mjs"');
  }

  return {
    output,
    format: "esm",
    platform,
    minify,
    sourcemap,
    external: bundle.external ?? [],
    define: bundle.define ?? {},
    loader,
    include: bundle.include ?? [],
    target: bundle.target,
  };
}

function resolveSourcemap(
  configured: BundleSpec["sourcemap"],
  override: boolean | undefined,
): "none" | "inline" {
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
      throw new SpecError(
        `bundle.sourcemap "${configured}" would create extra files and is not supported in single-file mode`,
      );
  }
}

function resolveAssets(
  assets: NonNullable<BundleSpec["assets"]>,
): Record<string, SupportedAssetLoader> {
  const loader: Record<string, SupportedAssetLoader> = {};

  for (const [extension, assetLoader] of Object.entries(assets)) {
    if (assetLoader !== "text" && assetLoader !== "json") {
      throw new SpecError(
        `bundle.assets loader "${assetLoader}" is not supported yet; use "text" or "json"`,
      );
    }

    const normalized = extension.startsWith(".") ? extension : `.${extension}`;
    loader[normalized] = assetLoader;
  }

  return loader;
}

