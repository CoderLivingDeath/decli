import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { packCommand } from "../../apps/client/src/platform/pack";
import { runPlatformCommand } from "../../apps/client/src/platform/commands";
import { verifyArchive, type PackageManifest } from "../../apps/client/src/platform/package-format";
import {
  blobPath,
  closeStore,
  listInstallFiles,
  listInstalls,
  openStore,
} from "../../apps/client/src/platform/store";

const directories: string[] = [];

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
  const keyId = "test-key";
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
          args: [
            { name: "name", type: "string", description: "Name", required: true },
          ],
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

function createRegistry(trustedKeys: Record<string, Uint8Array>, token: string) {
  const packages = new Map<string, StoredPackage>();
  const authorized = (request: Request): boolean =>
    request.headers.get("authorization") === `Bearer ${token}`;
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const segments = url.pathname.split("/").filter(Boolean);

      if (request.method === "POST" && segments.length === 2 && segments[0] === "v1" && segments[1] === "packages") {
        if (!authorized(request)) {
          return Response.json({ error: { code: "unauthorized", message: "bad token" } }, { status: 401 });
        }
        const bytes = new Uint8Array(await request.arrayBuffer());
        const verified = await verifyArchive(bytes, trustedKeys);
        packages.set(`${verified.manifest.name}@${verified.manifest.version}`, {
          bytes,
          manifest: verified.manifest,
          digest: verified.digest,
        });
        return Response.json(
          {
            name: verified.manifest.name,
            version: verified.manifest.version,
            digest: verified.digest,
            revision: verified.digest,
          },
          { status: 201 },
        );
      }

      if (request.method === "GET" && segments.length === 2 && segments[0] === "v1" && segments[1] === "packages") {
        if (!authorized(request)) {
          return Response.json({ error: { code: "unauthorized", message: "bad token" } }, { status: 401 });
        }
        const query = url.searchParams.get("q") ?? "";
        const names = new Map<string, { name: string; description: string; latestVersion: string }>();
        for (const entry of packages.values()) {
          if (!entry.manifest.name.includes(query)) {
            continue;
          }
          const current = names.get(entry.manifest.name);
          if (current === undefined || entry.manifest.version > current.latestVersion) {
            names.set(entry.manifest.name, {
              name: entry.manifest.name,
              description: entry.manifest.description ?? "",
              latestVersion: entry.manifest.version,
            });
          }
        }
        return Response.json({ packages: [...names.values()] });
      }

      if (request.method === "GET" && segments.length === 3 && segments[0] === "v1" && segments[1] === "packages") {
        if (!authorized(request)) {
          return Response.json({ error: { code: "unauthorized", message: "bad token" } }, { status: 401 });
        }
        const name = decodeURIComponent(segments[2]!);
        const versions = [...packages.values()]
          .filter((entry) => entry.manifest.name === name)
          .map((entry) => ({
            version: entry.manifest.version,
            digest: entry.digest,
            revision: entry.digest,
            publishedAt: new Date().toISOString(),
            signed: true,
          }));
        if (versions.length === 0) {
          return Response.json({ error: { code: "not_found", message: "missing" } }, { status: 404 });
        }
        return Response.json({ name, description: "", versions });
      }

      if (request.method === "GET" && segments.length === 4 && segments[0] === "v1" && segments[1] === "packages") {
        if (!authorized(request)) {
          return Response.json({ error: { code: "unauthorized", message: "bad token" } }, { status: 401 });
        }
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
          publishedAt: new Date().toISOString(),
          signed: true,
        });
      }

      if (
        request.method === "GET" &&
        segments.length === 5 &&
        segments[0] === "v1" &&
        segments[1] === "packages" &&
        segments[4] === "download"
      ) {
        if (!authorized(request)) {
          return Response.json({ error: { code: "unauthorized", message: "bad token" } }, { status: 401 });
        }
        const name = decodeURIComponent(segments[2]!);
        const version = decodeURIComponent(segments[3]!);
        const entry = packages.get(`${name}@${version}`);
        if (entry === undefined) {
          return Response.json({ error: { code: "not_found", message: "missing" } }, { status: 404 });
        }
        return new Response(entry.bytes, {
          headers: {
            "content-type": "application/gzip",
            "x-decli-digest": entry.digest,
          },
        });
      }

      return Response.json({ error: { code: "not_found", message: "route" } }, { status: 404 });
    },
  });

  return { server, baseUrl: `http://127.0.0.1:${server.port}`, packages };
}

afterEach(async () => {
  for (const dir of directories.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("registry client round trip", () => {
  test("pack, publish, search, install and run", async () => {
    const work = await makeDir("decli-client-work-");
    const home = await makeDir("decli-client-home-");
    await makeConfig(work);
    const key = await makeKey(work);
    const archive = join(work, "demo.tar.gz");
    const packed = await packCommand(
      ["--config", join(work, "cli.json"), "--out", archive, "--key", join(work, "key.json")],
      { cwd: work, env: { SOURCE_DATE_EPOCH: "1700000000" } },
    );

    const registry = createRegistry(
      { [key.keyId]: new Uint8Array(Buffer.from(key.publicKey, "base64")) },
      "test-token",
    );

    const env = {
      ...process.env,
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ [key.keyId]: key.publicKey }),
    };
    const sink = {
      text: "",
      write(chunk: string) {
        this.text += chunk;
      },
    };

    try {
      expect(
        await runPlatformCommand("login", [registry.baseUrl, "--token", "test-token"], {
          env,
          stdout: sink,
          stderr: sink,
        }),
      ).toBe(0);

      expect(
        await runPlatformCommand("publish", [archive, "--registry", registry.baseUrl], {
          env,
          stdout: sink,
          stderr: sink,
        }),
      ).toBe(0);

      sink.text = "";
      expect(
        await runPlatformCommand("search", ["demo", "--json", "--registry", registry.baseUrl], {
          env,
          stdout: sink,
          stderr: sink,
        }),
      ).toBe(0);
      const found = JSON.parse(sink.text) as { packages: Array<{ name: string }> };
      expect(found.packages[0]?.name).toBe("demo");

      expect(
        await runPlatformCommand(
          "install",
          ["demo@1.0.0", "--registry", registry.baseUrl],
          { env, stdout: sink, stderr: sink },
        ),
      ).toBe(0);

      sink.text = "";
      expect(await runPlatformCommand("list", [], { env, stdout: sink, stderr: sink })).toBe(0);
      expect(sink.text).toContain("demo@1.0.0");

      expect(
        await runPlatformCommand("run", ["demo", "greet", "World"], {
          cwd: work,
          env,
          stdout: sink,
          stderr: sink,
        }),
      ).toBe(0);
      expect(await Bun.file(join(work, "marker.txt")).text()).toBe("World");
      expect(registry.packages.get("demo@1.0.0")?.digest).toBe(packed.digest);

      const db = openStore(home);
      const installed = listInstalls(db)[0]!;
      const storedFile = listInstallFiles(db, installed)[0]!;
      closeStore(db);
      await Bun.write(blobPath(home, storedFile.digest), "corrupted");
      sink.text = "";
      expect(
        await runPlatformCommand("run", ["demo", "greet", "Again"], {
          cwd: work,
          env,
          stdout: sink,
          stderr: sink,
        }),
      ).toBe(1);
      expect(sink.text).toContain("corrupted");
    } finally {
      registry.server.stop(true);
    }
  });
});
