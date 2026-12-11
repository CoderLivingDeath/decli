import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { PlatformError } from "../platform/errors";
import { compareVersions } from "../platform/registry-client";
import { decliHome } from "../platform/home";

export const UI_API_VERSION = 1;
// shortcut: дублирует версию apps/client/package.json; обновить, когда релизы начнут её выводить.
export const CLIENT_VERSION = "0.1.0";

const FETCH_TIMEOUT_MS = 30_000;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export interface UiBuildFile {
  path: string;
  sha256: string;
  size: number;
}

export interface UiBuildManifest {
  version: string;
  apiVersion: number;
  clientVersion: string;
  files: UiBuildFile[];
}

export interface UiBuild {
  directory: string;
  manifest: UiBuildManifest;
}

export interface ResolveUiBuildOptions {
  source?: string;
  home?: string;
  env?: Record<string, string | undefined>;
  apiVersion?: number;
  clientVersion?: string;
}

export async function resolveUiBuild(options: ResolveUiBuildOptions = {}): Promise<UiBuild> {
  const env = options.env ?? process.env;
  const home = options.home ?? decliHome(env);
  const uiDir = join(home, "ui");
  const apiVersion = options.apiVersion ?? UI_API_VERSION;
  const clientVersion = options.clientVersion ?? CLIENT_VERSION;
  const source = resolveUiSource(options.source ?? env.DECLI_UI_SOURCE);

  await mkdir(uiDir, { recursive: true });
  await removeTemporaryBuilds(uiDir);

  const cached = await readCachedBuilds(uiDir);
  cached.sort((left, right) => compareVersions(right.version, left.version));

  const incompatible: string[] = [];
  for (const manifest of cached) {
    const reason = incompatibility(manifest, apiVersion, clientVersion);
    if (reason !== undefined) {
      incompatible.push(reason);
      continue;
    }

    const directory = join(uiDir, manifest.version);
    await verifyBuild(directory, manifest);
    return { directory, manifest };
  }

  if (source === undefined) {
    throw new PlatformError(
      `UI build is not available: no compatible cached build under ${uiDir} and no UI source configured (--ui-source or DECLI_UI_SOURCE)${incompatible.length === 0 ? "" : `; ${incompatible.join("; ")}`}`,
    );
  }

  try {
    const manifest = await fetchManifest(source, apiVersion, clientVersion);
    const directory = await downloadBuild(uiDir, source, manifest);
    return { directory, manifest };
  } catch (error) {
    if (error instanceof PlatformError) {
      const suffix = incompatible.length === 0
        ? ""
        : `; cached builds are incompatible: ${incompatible.join("; ")}`;
      const message = error.message.startsWith("UI build")
        ? `${error.message}${suffix}`
        : `UI build is not available: ${error.message}${suffix}`;
      throw new PlatformError(message);
    }
    throw error;
  }
}

export function resolveUiSource(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === "") {
    return undefined;
  }

  const raw = value.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PlatformError("invalid UI source: expected an absolute http(s) URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new PlatformError(`invalid UI source: unsupported protocol ${url.protocol}`);
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    throw new PlatformError(
      `UI source must use https outside loopback: ${url.origin}`,
    );
  }

  return raw;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function incompatibility(
  manifest: UiBuildManifest,
  apiVersion: number,
  clientVersion: string,
): string | undefined {
  if (manifest.apiVersion !== apiVersion) {
    return `build ${manifest.version} targets API version ${manifest.apiVersion}, client serves API version ${apiVersion}`;
  }
  if (!satisfiesVersionRange(manifest.clientVersion, clientVersion)) {
    return `build ${manifest.version} requires client ${manifest.clientVersion}, running client is ${clientVersion}`;
  }
  return undefined;
}

function satisfiesVersionRange(range: string, version: string): boolean {
  for (const alternative of range.split("||")) {
    if (satisfiesSimpleRange(alternative.trim(), version)) {
      return true;
    }
  }
  return false;
}

function satisfiesSimpleRange(range: string, version: string): boolean {
  if (range === "*" || range === "latest") {
    return true;
  }

  const match = /^(>=|<=|>|<|=|\^|~)?\s*v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/.exec(range);
  if (match === null) {
    return false;
  }

  const operator = match[1] ?? "=";
  const bound = match[2]!;
  const comparison = compareVersions(version, bound);

  switch (operator) {
    case ">=":
      return comparison >= 0;
    case "<=":
      return comparison <= 0;
    case ">":
      return comparison > 0;
    case "<":
      return comparison < 0;
    case "=":
      return comparison === 0;
    case "~": {
      const [major, minor] = parseVersion(bound);
      return comparison >= 0 && compareVersions(version, `${major}.${minor + 1}.0`) < 0;
    }
    case "^": {
      const [major, minor, patch] = parseVersion(bound);
      const upper = major > 0
        ? `${major + 1}.0.0`
        : minor > 0
          ? `0.${minor + 1}.0`
          : `0.0.${patch + 1}`;
      return comparison >= 0 && compareVersions(version, upper) < 0;
    }
    default:
      return false;
  }
}

function parseVersion(version: string): [number, number, number] {
  const parts = version.split("+")[0]!.split("-")[0]!.split(".");
  return [Number(parts[0] ?? "0"), Number(parts[1] ?? "0"), Number(parts[2] ?? "0")];
}

async function removeTemporaryBuilds(uiDir: string): Promise<void> {
  for (const entry of await readdir(uiDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith(".tmp-")) {
      await rm(join(uiDir, entry.name), { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function readCachedBuilds(uiDir: string): Promise<UiBuildManifest[]> {
  const builds: UiBuildManifest[] = [];
  for (const entry of await readdir(uiDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !VERSION_PATTERN.test(entry.name)) {
      continue;
    }

    const context = `cached UI build ${entry.name}`;
    let value: unknown;
    try {
      value = JSON.parse(await Bun.file(join(uiDir, entry.name, "manifest.json")).text());
    } catch {
      throw new PlatformError(`${context} has an unreadable manifest.json`);
    }

    const manifest = parseManifest(value, context);
    if (manifest.version !== entry.name) {
      throw new PlatformError(
        `${context} has a manifest for version ${manifest.version}`,
      );
    }
    builds.push(manifest);
  }
  return builds;
}

async function fetchManifest(
  source: string,
  apiVersion: number,
  clientVersion: string,
): Promise<UiBuildManifest> {
  const label = sourceOrigin(source);
  let response: Response;
  try {
    response = await fetch(buildUrl(source, "manifest.json"), {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new PlatformError(`cannot reach UI source ${label}`);
  }

  if (!response.ok) {
    throw new PlatformError(
      `UI source ${label} returned ${response.status} for manifest.json`,
    );
  }

  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new PlatformError(`UI source ${label} returned an invalid manifest.json`);
  }

  const manifest = parseManifest(value, `UI build manifest from ${label}`);
  const reason = incompatibility(manifest, apiVersion, clientVersion);
  if (reason !== undefined) {
    throw new PlatformError(`UI build is incompatible: ${reason}`);
  }
  return manifest;
}

async function downloadBuild(
  uiDir: string,
  source: string,
  manifest: UiBuildManifest,
): Promise<string> {
  const temporary = join(uiDir, `.tmp-${randomUUID()}`);
  await mkdir(temporary, { recursive: true });

  try {
    for (const file of manifest.files) {
      const bytes = await downloadFile(source, manifest.version, file);
      const target = resolveBuildFile(temporary, file.path);
      await mkdir(dirname(target), { recursive: true });
      await Bun.write(target, bytes);
    }

    await Bun.write(
      join(temporary, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );

    const directory = join(uiDir, manifest.version);
    await rm(directory, { recursive: true, force: true });
    await rename(temporary, directory);
    return directory;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function downloadFile(
  source: string,
  version: string,
  file: UiBuildFile,
): Promise<Uint8Array> {
  const label = sourceOrigin(source);
  let response: Response;
  try {
    response = await fetch(buildUrl(source, file.path), {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new PlatformError(
      `cannot download ${file.path} for UI build ${version} from ${label}`,
    );
  }

  if (!response.ok) {
    throw new PlatformError(
      `UI source ${label} returned ${response.status} for ${file.path}`,
    );
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== file.size) {
    throw new PlatformError(
      `UI build ${version} file ${file.path} has size ${bytes.byteLength}, expected ${file.size}`,
    );
  }

  const digest = sha256(bytes);
  if (digest !== file.sha256) {
    throw new PlatformError(
      `UI build ${version} file ${file.path} has digest ${digest}, expected ${file.sha256}`,
    );
  }
  return bytes;
}

async function verifyBuild(directory: string, manifest: UiBuildManifest): Promise<void> {
  for (const file of manifest.files) {
    const fullPath = resolveBuildFile(directory, file.path);
    const handle = Bun.file(fullPath);
    if (!(await handle.exists())) {
      throw new PlatformError(
        `UI build ${manifest.version} is corrupted: ${file.path} is missing`,
      );
    }

    const bytes = new Uint8Array(await handle.arrayBuffer());
    if (bytes.byteLength !== file.size) {
      throw new PlatformError(
        `UI build ${manifest.version} is corrupted: ${file.path} has size ${bytes.byteLength}, expected ${file.size}`,
      );
    }

    const digest = sha256(bytes);
    if (digest !== file.sha256) {
      throw new PlatformError(
        `UI build ${manifest.version} is corrupted: ${file.path} has digest ${digest}, expected ${file.sha256}`,
      );
    }
  }
}

function parseManifest(value: unknown, context: string): UiBuildManifest {
  const fail = (reason: string): never => {
    throw new PlatformError(`${context} is invalid: ${reason}`);
  };

  if (!isRecord(value)) {
    return fail("expected an object");
  }
  if (typeof value.version !== "string" || !VERSION_PATTERN.test(value.version)) {
    return fail("version must be a semantic version");
  }
  if (
    typeof value.apiVersion !== "number" ||
    !Number.isInteger(value.apiVersion) ||
    value.apiVersion < 0
  ) {
    return fail("apiVersion must be a non-negative integer");
  }
  if (typeof value.clientVersion !== "string" || value.clientVersion.trim() === "") {
    return fail("clientVersion must be a non-empty string");
  }
  if (!Array.isArray(value.files) || value.files.length === 0) {
    return fail("files must be a non-empty array");
  }

  const paths = new Set<string>();
  const files: UiBuildFile[] = value.files.map((entry, index) => {
    if (!isRecord(entry)) {
      return fail(`files[${index}] must be an object`);
    }
    if (typeof entry.path !== "string" || !isSafeRelativePath(entry.path)) {
      return fail(`files[${index}].path must be a safe relative path`);
    }
    if (paths.has(entry.path)) {
      return fail(`files[${index}].path duplicates ${entry.path}`);
    }
    paths.add(entry.path);
    if (typeof entry.sha256 !== "string" || !/^[0-9a-fA-F]{64}$/.test(entry.sha256)) {
      return fail(`files[${index}].sha256 must be a SHA-256 digest`);
    }
    if (
      typeof entry.size !== "number" ||
      !Number.isInteger(entry.size) ||
      entry.size < 0
    ) {
      return fail(`files[${index}].size must be a non-negative integer`);
    }
    return { path: entry.path, sha256: entry.sha256.toLowerCase(), size: entry.size };
  });

  return {
    version: value.version,
    apiVersion: value.apiVersion,
    clientVersion: value.clientVersion,
    files,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSafeRelativePath(path: string): boolean {
  if (path.length === 0 || path.includes("\\") || path.includes("\0") || path.startsWith("/")) {
    return false;
  }
  return path
    .split("/")
    .every((segment) => segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes(":"));
}

function resolveBuildFile(directory: string, relative: string): string {
  const root = resolve(directory);
  const full = resolve(root, ...relative.split("/"));
  if (!full.startsWith(`${root}${sep}`)) {
    throw new PlatformError(`UI build file escapes its directory: ${relative}`);
  }
  return full;
}

function buildUrl(source: string, path: string): URL {
  const url = new URL(source);
  const search = url.search;
  const hash = url.hash;
  url.search = "";
  url.hash = "";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  url.search = search;
  url.hash = hash;
  return url;
}

function sourceOrigin(source: string): string {
  try {
    return new URL(source).origin;
  } catch {
    return "UI source";
  }
}

function sha256(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}
