import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPlatformCommand } from "../../apps/client/src/platform/commands";
import { resolveUiBuild } from "../../apps/client/src/ui/build-cache";
import { packCommand } from "../../apps/client/src/platform/pack";
import { writeManifest } from "../../apps/client-web/scripts/manifest";

const directories: string[] = [];
const servers: Array<{ stop(force?: boolean): unknown; port?: number }> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.stop(true);
  }
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function makeDir(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

async function makeArchive(dir: string): Promise<{ archive: string; publicKey: string }> {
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
    "export async function run(): Promise<void> {}\n",
  );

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
  await Bun.write(join(dir, "key.json"), JSON.stringify({ keyId: "test-key", privateKey }));

  const archive = join(dir, "demo.tar.gz");
  await packCommand(
    ["--config", join(dir, "cli.json"), "--out", archive, "--key", join(dir, "key.json")],
    { cwd: dir, env: { SOURCE_DATE_EPOCH: "1700000000" } },
  );
  return { archive, publicKey };
}

async function serveBuild(directory: string): Promise<string> {
  await mkdir(join(directory, "assets"), { recursive: true });
  await Bun.write(join(directory, "index.html"), "<html><body>decli ui</body></html>");
  await Bun.write(join(directory, "assets", "app.js"), "console.log('decli ui');");
  await writeManifest(directory, "0.1.0");

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname.replace(/^\/+/, "");
      if (path === "") {
        return new Response("not found", { status: 404 });
      }
      const file = Bun.file(join(directory, ...path.split("/")));
      return (await file.exists())
        ? new Response(file)
        : new Response("not found", { status: 404 });
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port!}`;
}

function sink(): { text: string; write(chunk: string): void } {
  return {
    text: "",
    write(chunk: string) {
      this.text += chunk;
    },
  };
}

describe("UI preload on install", () => {
  test("caches the UI build so the first offline launch succeeds", async () => {
    const work = await makeDir("decli-preload-work-");
    const home = await makeDir("decli-preload-home-");
    const { archive, publicKey } = await makeArchive(work);
    const source = await serveBuild(await makeDir("decli-preload-ui-"));

    const env = {
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ "test-key": publicKey }),
      DECLI_UI_SOURCE: source,
    };
    const stdout = sink();
    const stderr = sink();

    const code = await runPlatformCommand("install", [archive], { env, stdout, stderr });

    expect(code).toBe(0);
    expect(stdout.text).toContain("installed demo@1.0.0");
    expect(stdout.text).toContain("UI 0.1.0 cached");
    expect(stderr.text).toBe("");
    expect(await Bun.file(join(home, "ui", "0.1.0", "index.html")).exists()).toBe(true);
    expect(await Bun.file(join(home, "ui", "0.1.0", "manifest.json")).exists()).toBe(true);

    const offline = await resolveUiBuild({ home, env: {} });
    expect(offline.manifest.version).toBe("0.1.0");
  });

  test("does not fail the install when the UI source is unreachable", async () => {
    const work = await makeDir("decli-preload-work-");
    const home = await makeDir("decli-preload-home-");
    const { archive, publicKey } = await makeArchive(work);

    const env = {
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ "test-key": publicKey }),
      DECLI_UI_SOURCE: "http://127.0.0.1:1",
    };
    const stdout = sink();
    const stderr = sink();

    const code = await runPlatformCommand("install", [archive], { env, stdout, stderr });

    expect(code).toBe(0);
    expect(stdout.text).toContain("installed demo@1.0.0");
    expect(stderr.text).toContain("warning: UI preload failed");
  });

  test("prefers the --ui-source flag over the environment", async () => {
    const work = await makeDir("decli-preload-work-");
    const home = await makeDir("decli-preload-home-");
    const { archive, publicKey } = await makeArchive(work);
    const source = await serveBuild(await makeDir("decli-preload-ui-"));

    const env = {
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ "test-key": publicKey }),
      DECLI_UI_SOURCE: "http://127.0.0.1:1",
    };
    const stdout = sink();
    const stderr = sink();

    const code = await runPlatformCommand("install", [archive, "--ui-source", source], {
      env,
      stdout,
      stderr,
    });

    expect(code).toBe(0);
    expect(stdout.text).toContain("UI 0.1.0 cached");
    expect(stderr.text).toBe("");
  });

  test("skips the preload when no UI source is configured", async () => {
    const work = await makeDir("decli-preload-work-");
    const home = await makeDir("decli-preload-home-");
    const { archive, publicKey } = await makeArchive(work);

    const env = {
      DECLI_HOME: home,
      DECLI_TRUSTED_KEYS: JSON.stringify({ "test-key": publicKey }),
    };
    const stdout = sink();
    const stderr = sink();

    const code = await runPlatformCommand("install", [archive], { env, stdout, stderr });

    expect(code).toBe(0);
    expect(stdout.text).toStartWith("installed demo@1.0.0 ");
    expect(stdout.text).not.toContain("cached");
    expect(stderr.text).toBe("");
  });
});
