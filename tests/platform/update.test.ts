import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPlatformCommand } from "../../apps/client/src/platform/commands";
import { packCommand } from "../../apps/client/src/platform/pack";
import {
  verifyArchive,
  type PackageManifest,
} from "../../apps/client/src/platform/package-format";
import { closeStore, listInstalls, openStore } from "../../apps/client/src/platform/store";

const directories: string[] = [];
const servers: Array<{ stop(force?: boolean): void }> = [];

async function makeDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  directories.push(dir);
  return dir;
}

async function makeKey(dir: string): Promise<{ keyId: string; publicKey: string }> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "Ed25519" } as never,
    true,
    ["sign", "verify"] as never,
  );
  const privateKey = Buffer.from(
    await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
  ).toString("base64");
  const publicKey = Buffer.from(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  ).toString("base64");
  const keyId = "update-key";
  await Bun.write(join(dir, "key.json"), JSON.stringify({ keyId, privateKey }));
  return { keyId, publicKey };
}

async function makeConfig(dir: string): Promise<void> {
  await Bun.write(
    join(dir, "cli.json"),
    JSON.stringify({
      specVersion: 1,
      name: "demo",
      version: "1.0.0",
      commands: {
        greet: {
          description: "Greet",
          handler: "./handler.ts#run",
          args: [{ name: "name", type: "string", description: "Name", required: true }],
        },
      },
    }),
  );
  await Bun.write(
    join(dir, "handler.ts"),
    'export async function run(ctx: { cwd: string; namedArgs: { name: string } }): Promise<void> {\n' +
      '  await Bun.write(ctx.cwd + "/marker.txt", String(ctx.namedArgs.name));\n' +
      "}\n",
  );
}

interface StoredPackage {
  bytes: Uint8Array;
  manifest: PackageManifest;
  digest: string;
}

async function packVersion(
  work: string,
  version: string,
): Promise<StoredPackage> {
  const out = join(work, `demo-${version}.tar.gz`);
  await packCommand(
    [
      "--config",
      join(work, "cli.json"),
      "--out",
      out,
      "--key",
      join(work, "key.json"),
      "--version",
      version,
    ],
    { cwd: work, env: { SOURCE_DATE_EPOCH: "1700000000" } },
  );
  const bytes = new Uint8Array(await Bun.file(out).arrayBuffer());
  const verified = await verifyArchive(bytes);
  return { bytes, manifest: verified.manifest, digest: verified.digest };
}

function createRegistry() {
  const packages = new Map<string, StoredPackage>();
  const broken = new Set<string>();
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const segments = url.pathname.split("/").filter(Boolean);
      if (segments[0] !== "v1" || segments[1] !== "packages") {
        return Response.json({ error: { code: "not_found", message: "route" } }, { status: 404 });
      }
      const name = decodeURIComponent(segments[2] ?? "");
      const version = segments[3] === undefined ? undefined : decodeURIComponent(segments[3]);

      if (request.method === "GET" && version === undefined) {
        const versions = [...packages.values()]
          .filter((entry) => entry.manifest.name === name)
          .map((entry) => ({
            version: entry.manifest.version,
            channel: entry.manifest.version.includes("-") ? "beta" : "stable",
            digest: entry.digest,
            revision: entry.digest,
            publishedAt: "2026-01-01T00:00:00.000Z",
            signed: true,
          }));
        if (versions.length === 0) {
          return Response.json(
            { error: { code: "not_found", message: `package ${name} not found` } },
            { status: 404 },
          );
        }
        return Response.json({ name, description: "", versions });
      }

      const entry = packages.get(`${name}@${version ?? ""}`);
      if (entry === undefined) {
        return Response.json(
          { error: { code: "not_found", message: `${name}@${version} not found` } },
          { status: 404 },
        );
      }

      if (request.method === "GET" && segments[4] === "download") {
        const body = broken.has(entry.manifest.version)
          ? (packages.get(`${name}@1.0.0`)?.bytes ?? entry.bytes)
          : entry.bytes;
        return new Response(body, {
          headers: { "content-type": "application/gzip", "x-decli-digest": entry.digest },
        });
      }

      return Response.json({
        name,
        version: entry.manifest.version,
        channel: entry.manifest.version.includes("-") ? "beta" : "stable",
        digest: entry.digest,
        revision: entry.digest,
        publishedAt: "2026-01-01T00:00:00.000Z",
        signed: true,
      });
    },
  });
  servers.push(server);
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    add(entry: StoredPackage) {
      packages.set(`${entry.manifest.name}@${entry.manifest.version}`, entry);
      return entry;
    },
    breakDownload(version: string) {
      broken.add(version);
    },
  };
}

function sink() {
  return {
    text: "",
    write(chunk: string) {
      this.text += chunk;
    },
  };
}

function installedVersions(home: string): string[] {
  const db = openStore(home);
  try {
    return listInstalls(db)
      .filter((record) => record.name === "demo")
      .map((record) => record.version);
  } finally {
    closeStore(db);
  }
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.stop(true);
  }
  for (const dir of directories.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("package update", () => {
  test("updates to the latest stable version, is idempotent and keeps the old version", async () => {
    const work = await makeDir("decli-update-work-");
    const home = await makeDir("decli-update-home-");
    await makeConfig(work);
    const key = await makeKey(work);
    const registry = createRegistry();
    const first = registry.add(await packVersion(work, "1.0.0"));
    const second = registry.add(await packVersion(work, "1.1.0"));
    const env = {
      ...process.env,
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ [key.keyId]: key.publicKey }),
    };
    const out = sink();
    const err = sink();

    expect(
      await runPlatformCommand("install", ["demo@1.0.0", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);

    out.text = "";
    expect(
      await runPlatformCommand("update", ["demo", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain(`updated demo 1.0.0 -> 1.1.0 ${second.digest}`);
    expect(installedVersions(home)).toEqual(["1.0.0", "1.1.0"]);

    out.text = "";
    expect(
      await runPlatformCommand("update", ["demo", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain(`demo@1.1.0 is up to date ${second.digest}`);

    out.text = "";
    expect(
      await runPlatformCommand("update", ["--all", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain("is up to date");

    expect(
      await runPlatformCommand("run", ["demo", "greet", "World"], {
        cwd: work,
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(await Bun.file(join(work, "marker.txt")).text()).toBe("World");
    expect(first.digest).not.toBe(second.digest);
  });

  test("reports unknown and not installed packages explicitly", async () => {
    const work = await makeDir("decli-update-work-");
    const home = await makeDir("decli-update-home-");
    await makeConfig(work);
    const key = await makeKey(work);
    const registry = createRegistry();
    registry.add(await packVersion(work, "1.0.0"));
    const env = {
      ...process.env,
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ [key.keyId]: key.publicKey }),
    };
    const out = sink();
    const err = sink();

    err.text = "";
    expect(
      await runPlatformCommand("update", ["demo", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(1);
    expect(err.text).toContain("not installed");

    expect(
      await runPlatformCommand("install", ["demo@1.0.0", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);

    err.text = "";
    expect(
      await runPlatformCommand("update", ["demo@9.9.9", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(1);
    expect(err.text).toContain("9.9.9");
    expect(installedVersions(home)).toEqual(["1.0.0"]);
  });

  test("keeps the working version when the update archive fails verification", async () => {
    const work = await makeDir("decli-update-work-");
    const home = await makeDir("decli-update-home-");
    await makeConfig(work);
    const key = await makeKey(work);
    const registry = createRegistry();
    registry.add(await packVersion(work, "1.0.0"));
    registry.add(await packVersion(work, "1.1.0"));
    registry.breakDownload("1.1.0");
    const env = {
      ...process.env,
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ [key.keyId]: key.publicKey }),
    };
    const out = sink();
    const err = sink();

    expect(
      await runPlatformCommand("install", ["demo@1.0.0", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);

    err.text = "";
    expect(
      await runPlatformCommand("update", ["demo", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(1);
    expect(err.text.length).toBeGreaterThan(0);
    expect(installedVersions(home)).toEqual(["1.0.0"]);

    expect(
      await runPlatformCommand("run", ["demo", "greet", "StillWorks"], {
        cwd: work,
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(await Bun.file(join(work, "marker.txt")).text()).toBe("StillWorks");
  });

  test("resolves stable and beta channels separately", async () => {
    const work = await makeDir("decli-update-work-");
    const home = await makeDir("decli-update-home-");
    await makeConfig(work);
    const key = await makeKey(work);
    const registry = createRegistry();
    registry.add(await packVersion(work, "1.0.0"));
    registry.add(await packVersion(work, "1.1.0"));
    registry.add(await packVersion(work, "2.0.0-beta.1"));
    const env = {
      ...process.env,
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ [key.keyId]: key.publicKey }),
    };
    const out = sink();
    const err = sink();

    expect(
      await runPlatformCommand("install", ["demo@1.0.0", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);

    out.text = "";
    expect(
      await runPlatformCommand("update", ["demo", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain("updated demo 1.0.0 -> 1.1.0");

    out.text = "";
    expect(
      await runPlatformCommand("update", ["demo@beta", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain("updated demo 1.1.0 -> 2.0.0-beta.1");
    expect(installedVersions(home)).toContain("2.0.0-beta.1");

    out.text = "";
    expect(
      await runPlatformCommand("update", ["demo@beta", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain("demo@2.0.0-beta.1 is up to date");

    out.text = "";
    expect(
      await runPlatformCommand("update", ["demo", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(out.text).toContain("demo@1.1.0 is up to date");

    expect(
      await runPlatformCommand("install", ["demo@1.1.0", "--registry", registry.baseUrl], {
        env,
        stdout: out,
        stderr: err,
      }),
    ).toBe(0);
    expect(installedVersions(home)).toEqual(["1.0.0", "1.1.0", "2.0.0-beta.1"]);
  });
});
