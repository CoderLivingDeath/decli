import { dirname, isAbsolute, relative, resolve } from "node:path";
import { loadConfig } from "../config/formats";
import { configSchema, HANDLER_REF_PATTERN, type CliConfig } from "../config/schema";
import { toIssues } from "../config/issues";
import { UsageError } from "./errors";
import {
  manifestDigest,
  sha256Hex,
  signManifest,
  type PackageFileEntry,
  type PackageManifest,
} from "./package-format";
import { multiFlag, parseArgs, stringFlag } from "./args";

export interface PackOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
}

export interface PackResult {
  archive: string;
  digest: string;
  name: string;
  version: string;
}

function collectRefs(value: unknown, refs: Set<string>): void {
  if (typeof value === "function") {
    throw new UsageError("inline functions cannot be packed; use ./file.ts#export references");
  }
  if (typeof value === "string") {
    if (HANDLER_REF_PATTERN.test(value)) {
      refs.add(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectRefs(item, refs);
    }
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectRefs(item, refs);
    }
  }
}

function refPath(ref: string): string {
  return ref.slice(0, ref.indexOf("#"));
}

async function loadKey(
  keyPath: string | undefined,
  env: Record<string, string | undefined>,
): Promise<{ keyId: string; privateKey: string }> {
  let raw: string;
  if (keyPath !== undefined) {
    raw = await Bun.file(resolve(keyPath)).text();
  } else if (env.DECLI_SIGNING_KEY !== undefined) {
    raw = env.DECLI_SIGNING_KEY;
  } else {
    throw new UsageError("pack requires --key <file> or DECLI_SIGNING_KEY");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UsageError("signing key must be JSON {keyId, privateKey}");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UsageError("signing key must be JSON {keyId, privateKey}");
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.keyId !== "string" || typeof record.privateKey !== "string") {
    throw new UsageError("signing key must be JSON {keyId, privateKey}");
  }
  return { keyId: record.keyId, privateKey: record.privateKey };
}

export async function packCommand(argv: readonly string[], options: PackOptions = {}): Promise<PackResult> {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const args = parseArgs(argv, { multi: ["include"] });

  const configArg = stringFlag(args, "config");
  if (configArg === undefined) {
    throw new UsageError("usage: decli pack --config <path> [--out <archive>] [--key <file>]");
  }

  const configPath = resolve(cwd, configArg);
  const configDir = dirname(configPath);
  const loaded = await loadConfig(configPath);
  const parsed = configSchema.safeParse(loaded);
  if (!parsed.success) {
    const details = toIssues(parsed.error)
      .map((issue) => `  ${issue.path || "<root>"}: ${issue.message}`)
      .join("\n");
    throw new UsageError(`invalid configuration:\n${details}`);
  }
  const config: CliConfig = parsed.data;

  const refs = new Set<string>();
  collectRefs(config, refs);

  const version = stringFlag(args, "version") ?? config.version;
  if (version === undefined) {
    throw new UsageError("package version is required: set version in the config or pass --version");
  }

  const key = await loadKey(stringFlag(args, "key"), env);
  const includePaths = multiFlag(args, "include");

  const entries: Record<string, string | File> = {
    "decli.json": `${JSON.stringify(config, null, 2)}\n`,
  };

  const sourceFiles = new Map<string, Uint8Array>();
  for (const ref of refs) {
    const path = refPath(ref);
    const absolute = resolve(configDir, path);
    const rel = relative(configDir, absolute);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      throw new UsageError(`handler path escapes the config directory: ${path}`);
    }
    const archivePath = rel.replace(/\\/g, "/");
    sourceFiles.set(archivePath, new Uint8Array(await Bun.file(absolute).arrayBuffer()));
  }

  for (const include of includePaths) {
    const absolute = resolve(cwd, include);
    const rel = relative(configDir, absolute);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      throw new UsageError(`included file escapes the config directory: ${include}`);
    }
    const archivePath = rel.replace(/\\/g, "/");
    sourceFiles.set(archivePath, new Uint8Array(await Bun.file(absolute).arrayBuffer()));
  }

  for (const [path, bytes] of sourceFiles) {
    entries[path] = new File([bytes], path);
  }

  const files: PackageFileEntry[] = Object.entries(entries)
    .map(([path, value]) => {
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array();
      return {
        path,
        size: typeof value === "string" ? bytes.byteLength : value.size,
        sha256: typeof value === "string" ? sha256Hex(bytes) : "",
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));

  for (const entry of files) {
    if (entry.sha256 !== "") {
      continue;
    }
    const value = entries[entry.path]!;
    const bytes =
      value instanceof File ? new Uint8Array(await value.arrayBuffer()) : new Uint8Array();
    entry.sha256 = sha256Hex(bytes);
  }

  const createdAt = (() => {
    const epoch = env.SOURCE_DATE_EPOCH;
    if (epoch === undefined) {
      return new Date().toISOString();
    }
    const seconds = Number(epoch);
    if (!Number.isFinite(seconds)) {
      throw new UsageError("SOURCE_DATE_EPOCH must be a number");
    }
    return new Date(seconds * 1000).toISOString();
  })();

  const manifest: PackageManifest = {
    manifestVersion: 1,
    name: config.name,
    version,
    revision: "pending",
    specVersion: 1,
    decliEngine: ">=0.1.0",
    entry: "decli.json",
    files,
    signatures: [],
    createdAt,
    description: config.description,
  };

  const signed = await signManifest(manifest, key.keyId, key.privateKey);
  const digest = manifestDigest(signed);
  entries["manifest.json"] = `${JSON.stringify(signed, null, 2)}\n`;

  const archive = new Bun.Archive(entries, { compress: "gzip" });
  const bytes = new Uint8Array(await archive.bytes());

  const output = resolve(cwd, stringFlag(args, "out") ?? `dist/${config.name}-${version}.tar.gz`);
  await Bun.write(output, bytes);

  return { archive: output, digest, name: config.name, version };
}
