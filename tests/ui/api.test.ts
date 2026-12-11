import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packCommand } from "../../apps/client/src/platform/pack";
import { runPlatformCommand } from "../../apps/client/src/platform/commands";
import {
  importTrustedKeys,
  verifyArchive,
  type PackageManifest,
} from "../../apps/client/src/platform/package-format";
import { compareVersions } from "../../apps/client/src/platform/registry-client";
import {
  closeStore,
  listInstalls,
  openStore,
} from "../../apps/client/src/platform/store";
import { createUiApi, type UiApi } from "../../apps/client/src/ui/api";
import type { UiBuild } from "../../apps/client/src/ui/build-cache";
import { startUiServer, type UiServer } from "../../apps/client/src/ui/server";

const DECLI_ENTRY = join(import.meta.dir, "..", "..", "apps", "client", "src", "bin", "decli.ts");
const OUTPUT_LIMIT = 1024 * 1024;

const HANDLER = `
export async function status() {
  process.stdout.write("status ok\\n");
  process.stderr.write("warn: status\\n");
  return 0;
}
export async function fail() {
  throw new Error("boom");
}
export async function needs(ctx: { namedArgs: { target: string } }) {
  process.stdout.write("target " + ctx.namedArgs.target + "\\n");
  return 0;
}
export async function echo(ctx: { namedArgs: { words: string[] }; options: Record<string, unknown> }) {
  process.stdout.write(JSON.stringify({ words: ctx.namedArgs.words, options: ctx.options }) + "\\n");
  return 0;
}
export async function big() {
  process.stdout.write("x".repeat(2 * 1024 * 1024));
  return 0;
}
export async function sleep() {
  await Bun.sleep(30_000);
  return 0;
}
`;

const CONFIG = {
  specVersion: 1,
  name: "demo",
  version: "1.0.0",
  description: "Fixture application",
  commands: {
    status: { description: "Status", handler: "./handler.ts#status" },
    fail: { description: "Fail", handler: "./handler.ts#fail" },
    needs: {
      description: "Needs a target",
      handler: "./handler.ts#needs",
      args: [{ name: "target", type: "string", description: "Target", required: true }],
    },
    echo: {
      description: "Echo values",
      handler: "./handler.ts#echo",
      args: [{ name: "words", type: "string", description: "Words", variadic: true }],
      options: [
        { name: "tag", short: "t", long: "tag", type: "string", description: "Tag", repeatable: true },
        { name: "quietish", long: "quietish", type: "boolean", description: "Quiet-ish" },
      ],
    },
    big: { description: "Large output", handler: "./handler.ts#big" },
    sleep: { description: "Sleep", handler: "./handler.ts#sleep" },
    secret: { description: "Hidden", handler: "./handler.ts#status", hidden: true },
    old: { description: "Old", handler: "./handler.ts#status", deprecated: "use status" },
    deploy: {
      description: "Deploy group",
      commands: {
        status: { description: "Deployment status", handler: "./handler.ts#status" },
      },
    },
    flag: {
      description: "Unsupported boolean",
      handler: "./handler.ts#status",
      options: [{ name: "flag", short: "f", type: "boolean", description: "Flag", default: true }],
    },
  },
};

interface StoredPackage {
  bytes: Uint8Array;
  manifest: PackageManifest;
  digest: string;
}

const directories: string[] = [];
const apis: UiApi[] = [];
const servers: UiServer[] = [];

let work = "";
let home = "";
let archive = "";
let env: Record<string, string | undefined> = {};
let registry: ReturnType<typeof startRegistry>;

async function makeDir(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

function startRegistry(packages: Map<string, StoredPackage>) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const segments = url.pathname.split("/").filter(Boolean);

      if (request.method === "GET" && segments.length === 2 && segments[1] === "packages") {
        const query = (url.searchParams.get("q") ?? "").toLowerCase();
        const names = new Map<string, { name: string; description: string; latestVersion: string }>();
        for (const entry of packages.values()) {
          if (!entry.manifest.name.toLowerCase().includes(query)) {
            continue;
          }
          const current = names.get(entry.manifest.name);
          if (current === undefined || compareVersions(entry.manifest.version, current.latestVersion) > 0) {
            names.set(entry.manifest.name, {
              name: entry.manifest.name,
              description: entry.manifest.description ?? "",
              latestVersion: entry.manifest.version,
            });
          }
        }
        return Response.json({ packages: [...names.values()] });
      }

      if (request.method === "GET" && segments.length === 3 && segments[1] === "packages") {
        const name = decodeURIComponent(segments[2]!);
        const versions = [...packages.values()]
          .filter((entry) => entry.manifest.name === name)
          .map((entry) => ({
            version: entry.manifest.version,
            digest: entry.digest,
            revision: entry.digest,
            publishedAt: "2024-01-01T00:00:00.000Z",
            signed: true,
          }));
        if (versions.length === 0) {
          return Response.json({ error: { code: "not_found", message: "missing" } }, { status: 404 });
        }
        return Response.json({
          name,
          description: packages.get(`${name}@${versions[0]!.version}`)?.manifest.description ?? "",
          versions,
        });
      }

      if (request.method === "GET" && segments.length === 4 && segments[1] === "packages") {
        const name = decodeURIComponent(segments[2]!);
        const version = decodeURIComponent(segments[3]!);
        const entry = packages.get(`${name}@${version}`);
        if (entry === undefined) {
          return Response.json({ error: { code: "not_found", message: "missing" } }, { status: 404 });
        }
        return Response.json({
          version,
          digest: entry.digest,
          revision: entry.digest,
          publishedAt: "2024-01-01T00:00:00.000Z",
          signed: true,
        });
      }

      if (
        request.method === "GET" &&
        segments.length === 5 &&
        segments[1] === "packages" &&
        segments[4] === "download"
      ) {
        const name = decodeURIComponent(segments[2]!);
        const version = decodeURIComponent(segments[3]!);
        const entry = packages.get(`${name}@${version}`);
        if (entry === undefined) {
          return Response.json({ error: { code: "not_found", message: "missing" } }, { status: 404 });
        }
        return new Response(entry.bytes, {
          headers: { "content-type": "application/gzip", "x-decli-digest": entry.digest },
        });
      }

      return Response.json({ error: { code: "not_found", message: "route" } }, { status: 404 });
    },
  });
  return { server, url: `http://127.0.0.1:${server.port}` };
}

async function makeKey(directory: string): Promise<{ keyId: string; publicKey: string }> {
  const pair = await crypto.subtle.generateKey(
    { name: "Ed25519" } as never,
    true,
    ["sign", "verify"] as never,
  );
  const privateKey = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64");
  const keyId = "test-key";
  await Bun.write(join(directory, "key.json"), JSON.stringify({ keyId, privateKey }));
  return { keyId, publicKey };
}

function createApi(overrides: Record<string, string | undefined> = {}): UiApi {
  const api = createUiApi({
    env: { ...env, ...overrides },
    cwd: work,
    entry: [process.execPath, DECLI_ENTRY],
    install: (reference, context) => runPlatformCommand("install", [reference], context),
  });
  apis.push(api);
  return api;
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1${path}`, init);
}

async function call(
  api: UiApi,
  method: string,
  path: string,
  body?: unknown,
  rawBody?: string,
): Promise<Response> {
  const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
  return api.handle(
    request(path, {
      method,
      ...(payload === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: payload }),
    }),
  );
}

async function install(api: UiApi, name = "demo", version = "1.0.0"): Promise<Response> {
  return call(api, "POST", "/api/v1/installs", { name, version });
}

async function installedNames(): Promise<string[]> {
  const db = openStore(home);
  try {
    return listInstalls(db).map((record) => `${record.name}@${record.version}`);
  } finally {
    closeStore(db);
  }
}

async function waitForRun(api: UiApi, runId: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const response = await call(api, "GET", `/api/v1/runs/${runId}`);
    expect(response.status).toBe(200);
    const state = (await response.json()) as Record<string, unknown>;
    if (state.status !== "running") {
      return state;
    }
    await Bun.sleep(10);
  }
  throw new Error(`run ${runId} did not finish`);
}

async function apiRun(
  api: UiApi,
  command: string,
  values: unknown = {},
): Promise<Record<string, unknown>> {
  const response = await call(api, "POST", "/api/v1/runs", {
    app: "demo",
    command,
    values,
  });
  expect(response.status).toBe(202);
  const started = (await response.json()) as { runId: string };
  return waitForRun(api, started.runId);
}

async function cliRun(args: readonly string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const child = Bun.spawn([process.execPath, DECLI_ENTRY, "run", ...args], {
    cwd: work,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

beforeAll(async () => {
  work = await makeDir("decli-ui-api-work-");
  home = await makeDir("decli-ui-api-home-");

  await Bun.write(join(work, "handler.ts"), HANDLER);
  await Bun.write(join(work, "cli.json"), JSON.stringify(CONFIG));
  const key = await makeKey(work);
  archive = join(work, "demo.tar.gz");
  await packCommand(
    ["--config", join(work, "cli.json"), "--out", archive, "--key", join(work, "key.json")],
    { cwd: work, env: { SOURCE_DATE_EPOCH: "1700000000" } },
  );

  const packages = new Map<string, StoredPackage>();
  const bytes = new Uint8Array(await Bun.file(archive).arrayBuffer());
  const trustedKeys = importTrustedKeys(JSON.stringify({ [key.keyId]: key.publicKey }));
  const verified = await verifyArchive(bytes, trustedKeys);
  packages.set(`${verified.manifest.name}@${verified.manifest.version}`, {
    bytes,
    manifest: verified.manifest,
    digest: verified.digest,
  });
  registry = startRegistry(packages);

  env = {
    ...process.env,
    DECLI_HOME: home,
    DECLI_REGISTRY: registry.url,
    DECLI_TRUSTED_KEYS: JSON.stringify({ [key.keyId]: key.publicKey }),
  };
});

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.stop(true);
  }
  for (const api of apis.splice(0)) {
    api.close();
  }
});

afterAll(async () => {
  registry.server.stop(true);
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("catalogue API", () => {
  test("lists installed apps with an unreachable registry and filters by q", async () => {
    const code = await runPlatformCommand("install", [archive], {
      cwd: work,
      env,
      stdout: { write: () => {} },
      stderr: { write: () => {} },
    });
    expect(code).toBe(0);

    const offline = createApi({ DECLI_REGISTRY: "http://127.0.0.1:1" });
    const response = await call(offline, "GET", "/api/v1/apps");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      apps: Array<{ name: string; installed: boolean; versions: string[] }>;
      registry: { status: string };
    };

    expect(body.registry.status).toBe("unavailable");
    expect(body.apps.find((app) => app.name === "demo")).toMatchObject({
      installed: true,
      versions: ["1.0.0"],
    });

    const filtered = await call(offline, "GET", "/api/v1/apps?q=missing");
    const filteredBody = (await filtered.json()) as { apps: unknown[] };
    expect(filteredBody.apps).toEqual([]);
  });

  test("merges registry entries and exposes versions, hidden and deprecated commands", async () => {
    const api = createApi();
    const catalogue = (await (await call(api, "GET", "/api/v1/apps?q=demo")).json()) as {
      apps: Array<{ name: string; installed: boolean }>;
      registry: { status: string };
    };
    expect(catalogue.registry.status).toBe("ok");

    const detail = await call(api, "GET", "/api/v1/apps/demo");
    expect(detail.status).toBe(200);
    const body = (await detail.json()) as {
      installed: boolean;
      versions: Array<{ version: string }>;
      availableVersions: Array<{ version: string }>;
      commands: Array<{ name: string; hidden: boolean; deprecated?: string }>;
      description: string;
    };

    expect(body.installed).toBe(true);
    expect(body.versions.map((entry) => entry.version)).toEqual(["1.0.0"]);
    expect(body.availableVersions.map((entry) => entry.version)).toEqual(["1.0.0"]);
    expect(body.description).toBe("Fixture application");

    const names = body.commands.map((command) => command.name);
    expect(names).toContain("status");
    expect(names).not.toContain("secret");
    expect(body.commands.find((command) => command.name === "old")?.deprecated).toBe("use status");
    expect(names).toContain("deploy status");

    const command = await call(api, "GET", "/api/v1/apps/demo/commands/status");
    expect(command.status).toBe(200);
    const commandBody = (await command.json()) as {
      command: { runnable: boolean; invocation: string; hidden: boolean };
    };
    expect(commandBody.command.runnable).toBe(true);
    expect(commandBody.command.hidden).toBe(false);
    expect(commandBody.command.invocation).toBe("decli run demo status");

    const nested = await call(api, "GET", "/api/v1/apps/demo/commands/deploy%20status");
    const nestedBody = (await nested.json()) as { command: { path: string[] } };
    expect(nestedBody.command.path).toEqual(["deploy", "status"]);

    const unsupported = await call(api, "GET", "/api/v1/apps/demo/commands/flag");
    const unsupportedBody = (await unsupported.json()) as {
      command: { runnable: boolean; reason: string };
    };
    expect(unsupportedBody.command.runnable).toBe(false);
    expect(unsupportedBody.command.reason).toContain("boolean");

    expect((await call(api, "GET", "/api/v1/apps/demo/commands/secret")).status).toBe(404);
    expect((await call(api, "GET", "/api/v1/apps/missing")).status).toBe(404);
  });
});

describe("install API", () => {
  test("installs through the registry and updates the catalogue without a restart", async () => {
    const api = createApi();
    const response = await install(api);
    expect(response.status).toBe(201);
    const body = (await response.json()) as { name: string; version: string };
    expect(body).toMatchObject({ name: "demo", version: "1.0.0" });

    expect(await installedNames()).toContain("demo@1.0.0");
    const catalogue = (await (await call(api, "GET", "/api/v1/apps?q=demo")).json()) as {
      apps: Array<{ name: string; installed: boolean; latestVersion: string }>;
    };
    expect(catalogue.apps.find((app) => app.name === "demo")).toMatchObject({
      installed: true,
      latestVersion: "1.0.0",
    });
  });

  test("returns 400 for bad references and 502 for registry failures without changing state", async () => {
    const api = createApi();
    expect((await call(api, "POST", "/api/v1/installs", { name: "" })).status).toBe(400);
    expect((await call(api, "POST", "/api/v1/installs", undefined, "{")).status).toBe(400);

    const before = await installedNames();
    const offline = createApi({ DECLI_REGISTRY: "http://127.0.0.1:1" });
    const failed = await install(offline, "absent", "9.9.9");
    expect(failed.status).toBe(502);
    expect((await failed.json()) as { error: { code: string } }).toMatchObject({
      error: { code: "registry_unavailable" },
    });
    expect(await installedNames()).toEqual(before);
  });
});

describe("run API", () => {
  test("matches the CLI for exit codes 0, 1 and 2", async () => {
    const api = createApi();
    const cases = [
      { command: "status", argv: ["demo", "status"], status: "succeeded", exitCode: 0 },
      { command: "fail", argv: ["demo", "fail"], status: "failed", exitCode: 1 },
      { command: "needs", argv: ["demo", "needs"], status: "failed", exitCode: 2 },
      { command: "deploy status", argv: ["demo", "deploy", "status"], status: "succeeded", exitCode: 0 },
    ] as const;

    for (const entry of cases) {
      const result = await apiRun(api, entry.command);
      const cli = await cliRun(entry.argv);

      expect(result.stdout).toBe(cli.stdout);
      expect(result.stderr).toBe(cli.stderr);
      expect(result.exitCode).toBe(cli.exitCode);
      expect(result.exitCode).toBe(entry.exitCode);
      expect(result.status).toBe(entry.status);
      expect(result.finishedAt).not.toBeNull();
    }
  });

  test("maps form values to argv exactly like the runtime parser", async () => {
    const api = createApi();
    const values = {
      args: { words: ["alpha", "beta"] },
      options: { tag: ["x", "y"], quietish: false },
    };
    const result = await apiRun(api, "echo", values);
    const cli = await cliRun([
      "demo",
      "echo",
      "alpha",
      "beta",
      "--tag",
      "x",
      "--tag",
      "y",
      "--no-quietish",
    ]);

    expect(result.stdout).toBe(cli.stdout);
    expect(result.stderr).toBe(cli.stderr);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"alpha","beta"');
  });

  test("caps output at 1 MiB, sets truncated and keeps the exit code", async () => {
    const api = createApi();
    const result = await apiRun(api, "big");
    expect(result.status).toBe("succeeded");
    expect(result.exitCode).toBe(0);
    expect(result.truncated).toBe(true);
    expect(String(result.stdout).length).toBe(OUTPUT_LIMIT);
  });

  test("keeps concurrent runs isolated", async () => {
    const api = createApi();
    const [first, second] = await Promise.all([
      apiRun(api, "echo", { args: { words: ["first"] } }),
      apiRun(api, "echo", { args: { words: ["second"] } }),
    ]);

    expect(first.stdout).toContain("first");
    expect(first.stdout).not.toContain("second");
    expect(second.stdout).toContain("second");
    expect(second.stdout).not.toContain("first");
  });

  test("cancels a running child and kills it on shutdown", async () => {
    const api = createApi();
    const started = await call(api, "POST", "/api/v1/runs", { app: "demo", command: "sleep" });
    expect(started.status).toBe(202);
    const { runId } = (await started.json()) as { runId: string };

    const cancelled = await call(api, "POST", `/api/v1/runs/${runId}/cancel`);
    expect(cancelled.status).toBe(200);
    const state = await waitForRun(api, runId);
    expect(state.status).toBe("cancelled");

    const second = await call(api, "POST", "/api/v1/runs", { app: "demo", command: "sleep" });
    const secondId = ((await second.json()) as { runId: string }).runId;
    api.close();
    const shutdownState = await waitForRun(api, secondId);
    expect(shutdownState.status).toBe("cancelled");

    expect((await call(api, "GET", "/api/v1/runs/unknown")).status).toBe(404);
    expect((await call(api, "POST", "/api/v1/runs/unknown/cancel")).status).toBe(404);
  });

  test("rejects unknown apps and hidden commands with 404", async () => {
    const api = createApi();
    const unknown = await call(api, "POST", "/api/v1/runs", { app: "absent", command: "status" });
    expect(unknown.status).toBe(404);
    const hidden = await call(api, "POST", "/api/v1/runs", { app: "demo", command: "secret" });
    expect(hidden.status).toBe(404);
  });
});

describe("server wiring", () => {
  test("serves the API behind the session and origin guards", async () => {
    const directory = await makeDir("decli-ui-api-build-");
    await mkdir(join(directory, "assets"), { recursive: true });
    const index = "<!doctype html><html><head></head><body></body></html>";
    await Bun.write(join(directory, "index.html"), index);
    const build: UiBuild = {
      directory,
      manifest: {
        version: "1.0.0",
        apiVersion: 1,
        clientVersion: "^0.1.0",
        files: [
          {
            path: "index.html",
            sha256: new Bun.CryptoHasher("sha256").update(index).digest("hex"),
            size: Buffer.byteLength(index),
          },
        ],
      },
    };

    const api = createApi();
    const server = await startUiServer({ build, port: 0, api });
    servers.push(server);

    const unauthorized = await fetch(`${server.url}/api/v1/apps`);
    expect(unauthorized.status).toBe(401);

    const forbidden = await fetch(`${server.url}/api/v1/runs`, {
      method: "POST",
      headers: { "X-Decli-Session": server.token, "content-type": "application/json" },
      body: JSON.stringify({ app: "demo", command: "status" }),
    });
    expect(forbidden.status).toBe(403);

    const catalogue = await fetch(`${server.url}/api/v1/apps?q=demo`, {
      headers: { "X-Decli-Session": server.token },
    });
    expect(catalogue.status).toBe(200);
    expect(await catalogue.json()).toMatchObject({ registry: { status: "ok" } });
  });
});
