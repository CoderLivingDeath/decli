import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { runCli } from "@decli/core";
import {
  loadAdaptiveDocument,
  runAdaptiveWorkflow,
  type AdaptiveDocument,
  type AdaptiveWorkflowResult,
} from "@decli/generation";
import {
  resumeWorkflow,
  runWorkflow,
  type WorkflowResult,
} from "@decli/workflow";
import { boolFlag, parseArgs, stringFlag } from "./args";
import { PlatformError, UsageError } from "./errors";
import {
  decliHome,
  registryUrl,
  removeToken,
  storeToken,
  storedToken,
} from "./home";
import {
  compareVersions,
  download,
  getVersion,
  publish,
  search,
  type ReleaseChannel,
} from "./registry-client";
import {
  importTrustedKeys,
  verifyArchive,
} from "./package-format";
import { packCommand } from "./pack";
import {
  closeStore,
  installArchive,
  listInstalls,
  openStore,
  removeInstall,
  resolveInstall,
  verifyInstall,
  type InstallRecord,
} from "./store";
import { createUiApi } from "../ui/api";
import { resolveUiBuild } from "../ui/build-cache";
import {
  UI_DEFAULT_HOST,
  resolveUiHost,
  resolveUiPort,
  startUiServer,
  type UiServer,
} from "../ui/server";

export interface PlatformOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdout?: { write(chunk: string): void };
  stderr?: { write(chunk: string): void };
}

export const PLATFORM_VERBS = new Set([
  "pack",
  "publish",
  "login",
  "logout",
  "search",
  "install",
  "update",
  "list",
  "uninstall",
  "run",
  "ui",
  "workflow",
]);

const UI_USAGE = `usage: decli ui [--host <loopback>] [--port <port>] [--ui-source <url>]

Starts the local client interface. Only loopback hosts are accepted:
127.0.0.1 (default), localhost or ::1. Default port: 7373.
The UI build comes from --ui-source, DECLI_UI_SOURCE or a verified cache
under DECLI_HOME/ui.
`;

function registryFor(env: Record<string, string | undefined>, explicit?: string): string {
  return registryUrl(explicit, env);
}

async function loginCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: [] });
  const registry = registryFor(options.env, stringFlag(args, "registry") ?? args.positionals[0]);
  const token = stringFlag(args, "token");
  if (token === undefined) {
    throw new UsageError("usage: decli login <registry> --token <token>");
  }
  await storeToken(decliHome(options.env), registry, token);
  options.stdout.write(`logged in to ${registry}\n`);
  return 0;
}

async function logoutCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: [] });
  const registry = registryFor(options.env, stringFlag(args, "registry") ?? args.positionals[0]);
  const removed = await removeToken(decliHome(options.env), registry);
  options.stdout.write(removed ? `logged out of ${registry}\n` : `no token stored for ${registry}\n`);
  return 0;
}

async function searchCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: ["json"] });
  const registry = registryFor(options.env, stringFlag(args, "registry"));
  const query = args.positionals[0] ?? "";
  const token = await storedToken(decliHome(options.env), registry);
  const packages = await search(registry, query, token);

  if (boolFlag(args, "json")) {
    options.stdout.write(`${JSON.stringify({ packages }, null, 2)}\n`);
    return 0;
  }

  if (packages.length === 0) {
    options.stdout.write("no packages found\n");
    return 0;
  }

  for (const entry of packages) {
    options.stdout.write(
      `${entry.name}\t${entry.latestVersion ?? "-"}\t${entry.description || ""}\n`,
    );
  }
  return 0;
}

async function publishCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: [] });
  const archive = args.positionals[0];
  if (archive === undefined) {
    throw new UsageError("usage: decli publish <archive> [--registry <url>] [--token <token>]");
  }

  const registry = registryFor(options.env, stringFlag(args, "registry"));
  const home = decliHome(options.env);
  const token = stringFlag(args, "token") ?? (await storedToken(home, registry));
  if (token === undefined) {
    throw new PlatformError(`no token for ${registry}; run decli login ${registry} --token <token>`);
  }

  const bytes = new Uint8Array(await Bun.file(resolve(options.cwd, archive)).arrayBuffer());
  const result = await publish(registry, token, bytes);
  options.stdout.write(`${result.name}@${result.version} ${result.digest}\n`);
  return 0;
}

// Предзагрузка UI не должна делать установку пакета неуспешной: офлайн-запуск
// остаётся вопросом кеша, а не целостности пакета.
async function preloadUiBuild(
  options: Required<PlatformOptions>,
  source: string | undefined,
): Promise<void> {
  if (source === undefined || source.trim() === "") {
    return;
  }
  try {
    const build = await resolveUiBuild({ source, env: options.env });
    options.stdout.write(`UI ${build.manifest.version} cached\n`);
  } catch (error) {
    options.stderr.write(`warning: UI preload failed: ${messageOf(error)}\n`);
  }
}

async function installVerified(
  options: Required<PlatformOptions>,
  bytes: Uint8Array,
  expectedDigest?: string,
): Promise<InstallRecord> {
  const trustedKeys = importTrustedKeys(options.env.DECLI_TRUSTED_KEYS);
  const verified = await verifyArchive(bytes, trustedKeys);
  if (expectedDigest !== undefined && verified.digest !== expectedDigest) {
    throw new PlatformError(
      `downloaded archive digest ${verified.digest} does not match registry digest ${expectedDigest}`,
    );
  }

  const home = decliHome(options.env);
  const db = openStore(home);
  try {
    return await installArchive(db, home, verified);
  } finally {
    closeStore(db);
  }
}

async function installFromBytes(
  options: Required<PlatformOptions>,
  bytes: Uint8Array,
  expectedDigest?: string,
  uiSource?: string,
): Promise<number> {
  const record = await installVerified(options, bytes, expectedDigest);
  options.stdout.write(`installed ${record.name}@${record.version} ${record.digest}\n`);
  await preloadUiBuild(options, uiSource ?? options.env.DECLI_UI_SOURCE);
  return 0;
}

async function installCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: [] });
  const reference = args.positionals[0];
  if (reference === undefined) {
    throw new UsageError(
      "usage: decli install <archive|name@version> [--registry <url>] [--ui-source <url>]",
    );
  }

  const uiSource = stringFlag(args, "ui-source");
  const localPath = resolve(options.cwd, reference);
  if (existsSync(localPath)) {
    const bytes = new Uint8Array(await Bun.file(localPath).arrayBuffer());
    return installFromBytes(options, bytes, undefined, uiSource);
  }

  if (reference.endsWith(".tar.gz") || reference.endsWith(".tgz")) {
    throw new PlatformError(`archive not found: ${localPath}`);
  }

  const registry = registryFor(options.env, stringFlag(args, "registry"));
  const token = await storedToken(decliHome(options.env), registry);
  const at = reference.lastIndexOf("@");
  const name = at > 0 ? reference.slice(0, at) : reference;
  const version = at > 0 ? reference.slice(at + 1) : "latest";
  const metadata = await getVersion(registry, name, version, token);
  const downloaded = await download(registry, name, metadata.version, token);
  if (downloaded.digest !== metadata.digest) {
    throw new PlatformError(
      `download digest ${downloaded.digest} does not match registry metadata ${metadata.digest}`,
    );
  }
  return installFromBytes(options, downloaded.bytes, metadata.digest, uiSource);
}

const UPDATE_USAGE = `usage: decli update <name[@version]> [--channel stable|beta] [--registry <url>]
       decli update --all [--channel stable|beta] [--registry <url>]`;

function splitReference(reference: string): { name: string; version?: string } {
  const at = reference.lastIndexOf("@");
  return at > 0
    ? { name: reference.slice(0, at), version: reference.slice(at + 1) }
    : { name: reference };
}

function channelFlag(value: string | undefined): ReleaseChannel {
  if (value === undefined) {
    return "stable";
  }
  if (value === "stable" || value === "beta") {
    return value;
  }
  throw new UsageError(`unknown channel '${value}'\n${UPDATE_USAGE}`);
}

async function updatePackage(
  name: string,
  version: string,
  options: Required<PlatformOptions>,
  registry: string,
  token: string | undefined,
): Promise<void> {
  const home = decliHome(options.env);
  const db = openStore(home);
  let installed: InstallRecord[];
  let current: InstallRecord | undefined;
  try {
    installed = listInstalls(db).filter((record) => record.name === name);
    // Активна версия, которую выбирает run без версии; для beta-only набора — старшая установленная.
    current =
      resolveInstall(db, name) ??
      installed.sort((left, right) => compareVersions(left.version, right.version)).at(-1);
  } finally {
    closeStore(db);
  }

  if (current === undefined) {
    throw new PlatformError(`package ${name} is not installed; run decli install ${name}`);
  }

  const metadata = await getVersion(registry, name, version, token);
  const target = installed.find((record) => record.version === metadata.version);
  if (
    target !== undefined &&
    target.digest === metadata.digest &&
    compareVersions(metadata.version, current.version) >= 0
  ) {
    options.stdout.write(`${name}@${metadata.version} is up to date ${metadata.digest}\n`);
    return;
  }
  if (compareVersions(metadata.version, current.version) < 0) {
    throw new PlatformError(
      `cannot update ${name} from ${current.version} to ${metadata.version}: downgrades are not supported`,
    );
  }

  const downloaded = await download(registry, name, metadata.version, token);
  if (downloaded.digest !== metadata.digest) {
    throw new PlatformError(
      `download digest ${downloaded.digest} does not match registry metadata ${metadata.digest}`,
    );
  }
  const record = await installVerified(options, downloaded.bytes, metadata.digest);
  options.stdout.write(
    `updated ${name} ${current.version} -> ${record.version} ${record.digest}\n`,
  );
}

async function updateCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: ["all"] });
  const all = boolFlag(args, "all");
  const reference = args.positionals[0];

  if ((all && reference !== undefined) || (!all && reference === undefined)) {
    throw new UsageError(UPDATE_USAGE);
  }
  if (args.positionals.length > 1) {
    throw new UsageError(`unexpected argument '${args.positionals[1]}'\n${UPDATE_USAGE}`);
  }

  const channel = channelFlag(stringFlag(args, "channel"));
  const registry = registryFor(options.env, stringFlag(args, "registry"));
  const token = await storedToken(decliHome(options.env), registry);

  if (all) {
    const db = openStore(decliHome(options.env));
    let names: string[];
    try {
      names = [...new Set(listInstalls(db).map((record) => record.name))];
    } finally {
      closeStore(db);
    }
    if (names.length === 0) {
      options.stdout.write("no packages installed\n");
      return 0;
    }

    let failed = false;
    for (const name of names) {
      try {
        await updatePackage(name, channel, options, registry, token);
      } catch (error) {
        failed = true;
        options.stderr.write(`error: ${messageOf(error)}\n`);
      }
    }
    return failed ? 1 : 0;
  }

  if (reference === undefined) {
    throw new UsageError(UPDATE_USAGE);
  }
  const { name, version } = splitReference(reference);
  await updatePackage(name, version ?? channel, options, registry, token);
  return 0;
}

async function listCommand(_argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const db = openStore(decliHome(options.env));
  try {
    const installs = listInstalls(db);
    if (installs.length === 0) {
      options.stdout.write("no packages installed\n");
      return 0;
    }
    for (const entry of installs) {
      options.stdout.write(`${entry.name}@${entry.version}\t${entry.digest}\t${entry.entry}\n`);
    }
    return 0;
  } finally {
    closeStore(db);
  }
}

async function uninstallCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: [] });
  const reference = args.positionals[0];
  if (reference === undefined) {
    throw new UsageError("usage: decli uninstall <name[@version]>");
  }
  const db = openStore(decliHome(options.env));
  try {
    const removed = await removeInstall(db, decliHome(options.env), reference);
    if (removed === undefined) {
      throw new PlatformError(`package ${reference} is not installed`);
    }
    options.stdout.write(`uninstalled ${removed.name}@${removed.version}\n`);
    return 0;
  } finally {
    closeStore(db);
  }
}

async function runCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const reference = argv[0];
  if (reference === undefined) {
    throw new UsageError("usage: decli run <name[@version]> <command> [args...]");
  }
  if (argv.length < 2) {
    throw new UsageError("usage: decli run <name[@version]> <command> [args...]");
  }

  const home = decliHome(options.env);
  const db = openStore(home);
  let record: InstallRecord | undefined;
  try {
    record = resolveInstall(db, reference);
    if (record !== undefined) {
      await verifyInstall(db, home, record);
    }
  } finally {
    closeStore(db);
  }
  if (record === undefined) {
    throw new PlatformError(`package ${reference} is not installed`);
  }

  return runCli({
    configPath: join(record.path, record.entry),
    argv: argv.slice(1),
    cwd: options.cwd,
    env: options.env,
    stdout: options.stdout,
    stderr: options.stderr,
  });
}

const WORKFLOW_USAGE = `usage: decli workflow run <workflow-file>
       decli workflow resume <workflow-file> [--run <id>]
`;

function reportWorkflow(
  result: WorkflowResult,
  options: Required<PlatformOptions>,
): void {
  if (result.status === "invalid") {
    options.stderr.write(`error: ${result.error ?? "invalid workflow"}\n`);
    return;
  }

  const skipped = new Set(result.skipped ?? []);

  for (const step of result.steps) {
    const outcome = skipped.has(step.id) ? "skipped" : step.status;
    options.stdout.write(`step ${step.id} ${outcome} (exit ${step.exitCode})\n`);
  }

  options.stdout.write(
    `workflow ${result.workflowId} run ${result.runId} ${result.status}\n`,
  );

  if (result.status === "failed") {
    const failed = result.steps.find((step) => step.id === result.failedStep);

    if (failed !== undefined && failed.stderr.length > 0) {
      options.stderr.write(failed.stderr);
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportAdaptiveWorkflow(
  result: AdaptiveWorkflowResult,
  options: Required<PlatformOptions>,
): void {
  if (result.status === "invalid") {
    options.stderr.write(`error: ${result.error?.message ?? "invalid workflow"}\n`);
    return;
  }

  const generated = new Set(result.generatedStepIds);

  for (const step of result.steps) {
    const source = generated.has(step.id) ? "generated" : "declared";
    options.stdout.write(
      `step ${step.id} ${source} ${step.status} (exit ${step.exitCode})\n`,
    );
  }

  const stopReason =
    result.stopReason === undefined ? "" : ` (${result.stopReason})`;
  options.stdout.write(
    `workflow ${result.workflowId} run ${result.runId} ${result.status}${stopReason}\n`,
  );

  if (result.error !== undefined) {
    options.stderr.write(
      `generation failed (${result.error.kind}): ${result.error.message}\n`,
    );
    return;
  }

  const failed = result.steps.find((step) => step.id === result.failedStep);

  if (failed !== undefined && failed.stderr.length > 0) {
    options.stderr.write(failed.stderr);
  }
}

async function workflowCommand(
  argv: readonly string[],
  options: Required<PlatformOptions>,
): Promise<number> {
  const args = parseArgs(argv);
  const [sub, file, ...extra] = args.positionals;

  if ((sub !== "run" && sub !== "resume") || file === undefined || extra.length > 0) {
    throw new UsageError(WORKFLOW_USAGE);
  }

  const allowedFlags = sub === "resume" ? new Set(["run"]) : new Set<string>();

  for (const flag of args.flags.keys()) {
    if (!allowedFlags.has(flag)) {
      throw new UsageError(`unknown option '--${flag}'\n${WORKFLOW_USAGE}`);
    }
  }

  const runId = stringFlag(args, "run");
  const workflowPath = resolve(options.cwd, file);

  let adaptive: AdaptiveDocument | undefined;

  try {
    adaptive = await loadAdaptiveDocument(workflowPath);
  } catch (error) {
    options.stderr.write(`error: ${messageOf(error)}\n`);
    return 2;
  }

  if (adaptive !== undefined) {
    if (sub === "resume") {
      options.stderr.write(
        `error: adaptive workflow "${adaptive.definition.name}" cannot be resumed\n`,
      );
      return 2;
    }

    const result = await runAdaptiveWorkflow({
      workflowPath,
      cwd: options.cwd,
      env: options.env,
    });

    reportAdaptiveWorkflow(result, options);
    return result.exitCode;
  }

  const result =
    sub === "run"
      ? await runWorkflow({ workflowPath, cwd: options.cwd, env: options.env })
      : await resumeWorkflow({
          workflowPath,
          ...(runId === undefined ? {} : { runId }),
          cwd: options.cwd,
          env: options.env,
        });

  reportWorkflow(result, options);
  return result.exitCode;
}

async function uiCommand(argv: readonly string[], options: Required<PlatformOptions>): Promise<number> {
  const args = parseArgs(argv, { booleans: ["help"] });
  if (boolFlag(args, "help")) {
    options.stdout.write(UI_USAGE);
    return 0;
  }
  if (args.positionals.length > 0) {
    throw new UsageError(`unexpected argument '${args.positionals[0]}'`);
  }

  const host = resolveUiHost(stringFlag(args, "host") ?? UI_DEFAULT_HOST);
  const port = resolveUiPort(stringFlag(args, "port"));
  const build = await resolveUiBuild({
    source: stringFlag(args, "ui-source"),
    env: options.env,
  });

  const api = createUiApi({
    env: options.env,
    cwd: options.cwd,
    install: (reference, context) => runPlatformCommand("install", [reference], context),
  });
  const server = await startUiServer({ build, host, port, api });
  // Токен намеренно не печатается: только адрес и версия сборки.
  options.stdout.write(`decli ui listening on ${server.url} (UI ${build.manifest.version})\n`);

  await waitForShutdown(server);
  return 0;
}

function waitForShutdown(server: UiServer): Promise<void> {
  return new Promise((resolve) => {
    const shutdown = (): void => {
      process.off("SIGINT", shutdown);
      process.off("SIGTERM", shutdown);
      server.stop();
      resolve();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

export async function runPlatformCommand(
  verb: string,
  argv: readonly string[],
  options: PlatformOptions = {},
): Promise<number> {
  const resolved: Required<PlatformOptions> = {
    cwd: options.cwd ?? process.cwd(),
    env: options.env ?? process.env,
    stdout: options.stdout ?? process.stdout,
    stderr: options.stderr ?? process.stderr,
  };

  try {
    switch (verb) {
      case "pack": {
        const result = await packCommand(argv, { cwd: resolved.cwd, env: resolved.env });
        resolved.stdout.write(`packed ${result.archive} ${result.digest}\n`);
        return 0;
      }
      case "login":
        return await loginCommand(argv, resolved);
      case "logout":
        return await logoutCommand(argv, resolved);
      case "search":
        return await searchCommand(argv, resolved);
      case "publish":
        return await publishCommand(argv, resolved);
      case "install":
        return await installCommand(argv, resolved);
      case "update":
        return await updateCommand(argv, resolved);
      case "list":
        return await listCommand(argv, resolved);
      case "uninstall":
        return await uninstallCommand(argv, resolved);
      case "run":
        return await runCommand(argv, resolved);
      case "ui":
        return await uiCommand(argv, resolved);
      case "workflow":
        return await workflowCommand(argv, resolved);
      default:
        throw new UsageError(`unknown platform command '${verb}'`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    resolved.stderr.write(`error: ${message}\n`);
    return error instanceof PlatformError ? error.exitCode : 1;
  }
}

export function isPlatformVerb(token: string): boolean {
  return PLATFORM_VERBS.has(token);
}
