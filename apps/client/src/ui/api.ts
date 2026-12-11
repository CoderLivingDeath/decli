import { join } from "node:path";
import { loadConfig, validateConfig } from "@decli/core";
import {
  buildArgv,
  describeApp,
  listCommands,
  type AppDescriptor,
  type CommandDescriptor,
  type FormValues,
} from "@decli/sdk";
import {
  decliHome,
  registryUrl,
  storedToken,
} from "../platform/home";
import {
  compareVersions,
  getPackage,
  highestVersion,
  search,
  type RegistryPackageDetails,
} from "../platform/registry-client";
import {
  closeStore,
  listInstalls,
  openStore,
  resolveInstall,
  type InstallRecord,
} from "../platform/store";
import { jsonError, jsonResponse } from "./static";
import { createRunManager, type RunManager } from "./runs";

const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;

export interface UiInstallContext {
  env: Record<string, string | undefined>;
  cwd: string;
  stdout: { write(chunk: string): void };
  stderr: { write(chunk: string): void };
}

export type UiInstaller = (reference: string, context: UiInstallContext) => Promise<number>;

export interface UiApiOptions {
  env?: Record<string, string | undefined>;
  cwd?: string;
  /** Существующий путь установки (decli install) — циклов импорта с commands.ts нет. */
  install: UiInstaller;
  runs?: RunManager;
  entry?: string[];
}

export interface UiApi {
  handle(request: Request, pathname?: string): Promise<Response>;
  close(): void;
}

interface RegistryFailure {
  status: "unavailable";
  message: string;
}

interface RegistryOk {
  status: "ok";
}

type RegistryState = RegistryOk | RegistryFailure;

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function createUiApi(options: UiApiOptions): UiApi {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const home = decliHome(env);
  const registry = registryUrl(undefined, env);
  const runs =
    options.runs ??
    createRunManager({ cwd, env, ...(options.entry !== undefined ? { entry: options.entry } : {}) });

  let installQueue: Promise<unknown> = Promise.resolve();

  function serializeInstall<T>(task: () => Promise<T>): Promise<T> {
    const next = installQueue.then(task, task);
    installQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function handle(request: Request, pathname?: string): Promise<Response> {
    try {
      return await route(request, pathname ?? new URL(request.url).pathname);
    } catch (error) {
      if (error instanceof ApiError) {
        return jsonError(error.status, error.code, error.message);
      }
      const message = error instanceof Error ? error.message : String(error);
      return jsonError(500, "internal_error", message);
    }
  }

  async function route(request: Request, pathname: string): Promise<Response> {
    const segments = decodeSegments(pathname);
    if (segments === undefined || segments[0] !== "api" || segments[1] !== "v1") {
      return jsonError(404, "not_found", "unknown API endpoint");
    }

    const rest = segments.slice(2);
    const method = request.method.toUpperCase();

    if (rest[0] === "apps") {
      if (rest.length === 1 && method === "GET") {
        return listCatalogue(new URL(request.url).searchParams.get("q") ?? "");
      }
      if (rest.length === 2 && method === "GET") {
        return appDetail(rest[1]!);
      }
      if (rest.length === 4 && rest[2] === "commands" && method === "GET") {
        return commandDetail(rest[1]!, rest[3]!);
      }
    }

    if (rest[0] === "installs" && rest.length === 1) {
      if (method !== "POST") {
        return jsonError(405, "method_not_allowed", "method not allowed");
      }
      return installApp(request);
    }

    if (rest[0] === "runs") {
      if (rest.length === 1 && method === "POST") {
        return startRun(request);
      }
      if (rest.length === 2 && method === "GET") {
        const state = runs.get(rest[1]!);
        if (state === undefined) {
          throw new ApiError(404, "run_not_found", `run ${rest[1]} is not known`);
        }
        return jsonResponse(state);
      }
      if (rest.length === 3 && rest[2] === "cancel" && method === "POST") {
        const state = runs.cancel(rest[1]!);
        if (state === undefined) {
          throw new ApiError(404, "run_not_found", `run ${rest[1]} is not known`);
        }
        return jsonResponse(state);
      }
    }

    return jsonError(404, "not_found", "unknown API endpoint");
  }

  async function listCatalogue(query: string): Promise<Response> {
    const filter = query.trim().toLowerCase();
    const installed = withStore(home, (db) => listInstalls(db));
    const groups = new Map<string, InstallRecord[]>();
    for (const record of installed) {
      const group = groups.get(record.name);
      if (group === undefined) {
        groups.set(record.name, [record]);
      } else {
        group.push(record);
      }
    }

    const apps: Array<Record<string, unknown>> = [];
    for (const name of [...groups.keys()].sort()) {
      if (filter !== "" && !name.toLowerCase().includes(filter)) {
        continue;
      }
      const versions = groups.get(name)!;
      apps.push({
        name,
        installed: true,
        versions: versions.map((record) => record.version).sort(compareVersions),
        latestVersion: highestVersion(versions) ?? versions[0]!.version,
      });
    }

    let state: RegistryState;
    try {
      const packages = await search(registry, query, await token());
      for (const entry of packages) {
        if (groups.has(entry.name)) {
          continue;
        }
        apps.push({
          name: entry.name,
          installed: false,
          description: entry.description,
          latestVersion: entry.latestVersion,
        });
      }
      state = { status: "ok" };
    } catch (error) {
      state = { status: "unavailable", message: messageOf(error) };
    }

    apps.sort((left, right) => String(left.name).localeCompare(String(right.name)));
    return jsonResponse({ apps, registry: state });
  }

  async function appDetail(name: string): Promise<Response> {
    const records = withStore(home, (db) =>
      listInstalls(db).filter((record) => record.name === name),
    );

    let details: RegistryPackageDetails | undefined;
    let state: RegistryState;
    try {
      details = await getPackage(registry, name, await token());
      state = { status: "ok" };
    } catch (error) {
      state = { status: "unavailable", message: messageOf(error) };
    }

    const stable = records.filter((record) => !record.version.includes("-"));
    const latest = (stable.length > 0 ? stable : records)
      .slice()
      .sort((left, right) => compareVersions(left.version, right.version))
      .at(-1);

    if (latest === undefined && details === undefined) {
      throw new ApiError(404, "app_not_found", `application ${name} is neither installed nor published`);
    }

    let app: AppDescriptor | undefined;
    if (latest !== undefined) {
      app = await describeInstalled(latest);
    }

    return jsonResponse({
      name,
      installed: latest !== undefined,
      installedVersion: latest?.version ?? null,
      versions: records.map((record) => ({
        version: record.version,
        digest: record.digest,
        installedAt: record.installedAt,
      })),
      availableVersions: details?.versions ?? [],
      description: details?.description ?? app?.description ?? "",
      commands: app === undefined ? [] : listCommands(app),
      registry: state,
    });
  }

  async function commandDetail(name: string, commandName: string): Promise<Response> {
    const record = installedRecord(name);
    if (record === undefined) {
      throw new ApiError(404, "app_not_installed", `application ${name} is not installed`);
    }
    const app = await describeInstalled(record);
    const command = app.commands.find((candidate) => candidate.name === commandName);
    if (command === undefined || command.hidden) {
      throw new ApiError(404, "command_not_found", `command ${commandName} is not available in ${name}`);
    }
    return jsonResponse({ app: name, version: record.version, command });
  }

  async function installApp(request: Request): Promise<Response> {
    const body = await readJson(request);
    const name = body.name;
    const version = body.version;
    if (typeof name !== "string" || !PACKAGE_NAME.test(name)) {
      throw new ApiError(400, "bad_reference", "install requires a package name");
    }
    if (version !== undefined && (typeof version !== "string" || !VERSION.test(version))) {
      throw new ApiError(400, "bad_reference", "install version must be a version string");
    }

    const reference = version === undefined ? name : `${name}@${version}`;
    let stderr = "";
    const code = await serializeInstall(() =>
      options.install(reference, {
        env,
        cwd,
        stdout: { write: () => {} },
        stderr: { write: (chunk) => { stderr += chunk; } },
      }),
    );

    if (code !== 0) {
      const message = stderr.replace(/^error:\s*/m, "").trim() || `install failed with code ${code}`;
      if (code === 2) {
        throw new ApiError(400, "bad_reference", message);
      }
      throw new ApiError(502, "registry_unavailable", message);
    }

    const record = installedRecord(name);
    return jsonResponse(
      {
        name,
        version: record?.version ?? version ?? null,
        message: stderr.trim() === "" ? `installed ${reference}` : stderr.trim(),
      },
      201,
    );
  }

  async function startRun(request: Request): Promise<Response> {
    const body = await readJson(request);
    const app = body.app;
    const version = body.version;
    const commandName = body.command;
    if (typeof app !== "string" || !PACKAGE_NAME.test(app)) {
      throw new ApiError(400, "bad_request", "run requires an application name");
    }
    if (version !== undefined && (typeof version !== "string" || !VERSION.test(version))) {
      throw new ApiError(400, "bad_request", "run version must be a version string");
    }
    if (typeof commandName !== "string" || commandName.trim() === "") {
      throw new ApiError(400, "bad_request", "run requires a command name");
    }
    const values = body.values ?? {};
    if (!isFormValues(values)) {
      throw new ApiError(400, "bad_request", "run values must map argument and option names to scalars");
    }

    const reference = version === undefined ? app : `${app}@${version}`;
    const record = installedRecord(reference);
    if (record === undefined) {
      throw new ApiError(404, "app_not_installed", `package ${reference} is not installed`);
    }

    const descriptor = await describeInstalled(record);
    const command = descriptor.commands.find((candidate) => candidate.name === commandName);
    if (command === undefined || command.hidden) {
      throw new ApiError(404, "command_not_found", `command ${commandName} is not available in ${record.name}`);
    }
    if (!command.runnable) {
      throw new ApiError(
        400,
        "unsupported_command",
        command.reason ?? `command ${commandName} cannot be run from the interface`,
      );
    }

    let argv: string[];
    try {
      argv = buildArgv(command, values);
    } catch (error) {
      throw new ApiError(400, "unsupported_command", messageOf(error));
    }

    const runId = runs.start({ reference, command: command.path, argv });
    return jsonResponse({ runId }, 202);
  }

  function installedRecord(reference: string): InstallRecord | undefined {
    return withStore(home, (db) => resolveInstall(db, reference));
  }

  async function describeInstalled(record: InstallRecord): Promise<AppDescriptor> {
    let raw: unknown;
    try {
      raw = await loadConfig(join(record.path, record.entry));
    } catch (error) {
      throw new ApiError(
        500,
        "invalid_config",
        `cannot load ${record.name}@${record.version}: ${messageOf(error)}`,
      );
    }
    const parsed = validateConfig(raw);
    if (!parsed.ok) {
      throw new ApiError(
        500,
        "invalid_config",
        `invalid configuration in ${record.name}@${record.version}: ${parsed.issues
          .map((issue) => `${issue.path || "<root>"}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    return describeApp(parsed.config);
  }

  async function token(): Promise<string | undefined> {
    return storedToken(home, registry);
  }

  return {
    handle,
    close: () => runs.close(),
  };
}

function withStore<T>(
  home: string,
  action: (db: ReturnType<typeof openStore>) => T,
): T {
  const db = openStore(home);
  try {
    return action(db);
  } finally {
    closeStore(db);
  }
}

function decodeSegments(pathname: string): string[] | undefined {
  const raw = pathname.split("/").filter((segment) => segment.length > 0);
  try {
    return raw.map((segment) => decodeURIComponent(segment));
  } catch {
    return undefined;
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new ApiError(400, "bad_request", "request body must be valid JSON");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "bad_request", "request body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

function isFormValues(value: unknown): value is FormValues {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  for (const group of ["args", "options"] as const) {
    const fields = (value as Record<string, unknown>)[group];
    if (fields === undefined) {
      continue;
    }
    if (fields === null || typeof fields !== "object" || Array.isArray(fields)) {
      return false;
    }
    for (const field of Object.values(fields as Record<string, unknown>)) {
      if (!isFieldValue(field)) {
        return false;
      }
    }
  }
  return true;
}

function isFieldValue(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return true;
  }
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "string" || typeof item === "number" || typeof item === "boolean",
    )
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
