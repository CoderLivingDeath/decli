import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PlatformError } from "../../apps/client/src/platform/errors";
import {
  CLIENT_VERSION,
  UI_API_VERSION,
  resolveUiBuild,
  type UiBuildFile,
  type UiBuildManifest,
} from "../../apps/client/src/ui/build-cache";

interface FixtureFile {
  path: string;
  content: string;
}

interface FixtureBuild {
  manifest: UiBuildManifest;
  files: FixtureFile[];
}

interface SourceOptions {
  failFile?: string;
  manifestStatus?: number;
}

const directories: string[] = [];
const servers: Array<{ stop(force?: boolean): unknown }> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.stop(true);
  }
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "decli-ui-"));
  directories.push(directory);
  return directory;
}

function sha256(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

function buildFixture(
  version: string,
  compatibility: Partial<Pick<UiBuildManifest, "apiVersion" | "clientVersion">> = {},
  files: FixtureFile[] = [
    { path: "index.html", content: "<html><body>decli ui</body></html>" },
    { path: "assets/app.js", content: "console.log('decli ui');" },
  ],
): FixtureBuild {
  return {
    manifest: {
      version,
      apiVersion: compatibility.apiVersion ?? UI_API_VERSION,
      clientVersion: compatibility.clientVersion ?? `^${CLIENT_VERSION}`,
      files: files.map((file) => ({
        path: file.path,
        sha256: sha256(file.content),
        size: Buffer.byteLength(file.content),
      })),
    },
    files,
  };
}

function startSource(build: FixtureBuild, options: SourceOptions = {}) {
  const state = { build, options };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);

      if (path === "/builds/manifest.json") {
        if (state.options.manifestStatus !== undefined) {
          return new Response("failure", { status: state.options.manifestStatus });
        }
        return Response.json(state.build.manifest);
      }

      if (path.startsWith("/builds/")) {
        const relative = path.slice("/builds/".length);
        if (state.options.failFile === relative) {
          return new Response("failure", { status: 500 });
        }
        const file = state.build.files.find((entry) => entry.path === relative);
        if (file === undefined) {
          return new Response("not found", { status: 404 });
        }
        return new Response(file.content);
      }

      return new Response("not found", { status: 404 });
    },
  });
  servers.push(server);

  return {
    source: `http://127.0.0.1:${server.port}/builds`,
    state,
    server,
  };
}

async function stopSource(source: ReturnType<typeof startSource>): Promise<void> {
  const index = servers.indexOf(source.server);
  if (index !== -1) {
    servers.splice(index, 1);
  }
  await source.server.stop(true);
}

async function writeCachedBuild(home: string, build: FixtureBuild): Promise<string> {
  const directory = join(home, "ui", build.manifest.version);
  for (const file of build.files) {
    const target = join(directory, ...file.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, file.content);
  }
  await Bun.write(join(directory, "manifest.json"), JSON.stringify(build.manifest));
  return directory;
}

async function failure(promise: Promise<unknown>): Promise<PlatformError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PlatformError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the UI build to be rejected");
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function fileEntry(path: string, content: string): UiBuildFile {
  return { path, sha256: sha256(content), size: Buffer.byteLength(content) };
}

describe("UI build cache", () => {
  test("downloads, verifies and reuses a build offline", async () => {
    const home = await tempDirectory();
    const build = buildFixture("1.0.0");
    const source = startSource(build);

    const first = await resolveUiBuild({ home, source: source.source });
    expect(first.directory).toBe(join(home, "ui", "1.0.0"));
    expect(await Bun.file(join(first.directory, "index.html")).text()).toContain("decli ui");
    expect(await Bun.file(join(first.directory, "manifest.json")).json()).toMatchObject({
      version: "1.0.0",
      apiVersion: UI_API_VERSION,
    });
    expect((await readdir(join(home, "ui"))).filter((name) => name.startsWith(".tmp-"))).toEqual([]);

    await stopSource(source);

    const second = await resolveUiBuild({ home, env: {} });
    expect(second.directory).toBe(first.directory);
    expect(second.manifest.version).toBe("1.0.0");
  });

  test("resolves source and home from the environment", async () => {
    const root = await tempDirectory();
    const home = join(root, "home");
    const source = startSource(buildFixture("1.0.0"));

    const resolved = await resolveUiBuild({
      env: { DECLI_HOME: home, DECLI_UI_SOURCE: source.source },
    });

    expect(resolved.directory).toBe(join(home, "ui", "1.0.0"));
  });

  test("fails with code 1 when no cache and no source exist", async () => {
    const home = await tempDirectory();

    const error = await failure(resolveUiBuild({ home, env: {} }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("UI build is not available");
    expect(error.message).toContain("--ui-source");
  });

  test("rejects a corrupted cached build", async () => {
    const home = await tempDirectory();
    const source = startSource(buildFixture("1.0.0"));
    await resolveUiBuild({ home, source: source.source });
    await Bun.write(join(home, "ui", "1.0.0", "index.html"), "tampered");

    const error = await failure(resolveUiBuild({ home, env: {} }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("index.html");
    expect(error.message).toContain("corrupted");
  });

  test("reports incompatible cached API and client versions", async () => {
    const home = await tempDirectory();
    await writeCachedBuild(home, buildFixture("1.0.0", { apiVersion: 2 }));
    await writeCachedBuild(home, buildFixture("0.9.0", { clientVersion: "^9.0.0" }));

    const error = await failure(resolveUiBuild({ home, env: {} }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("targets API version 2");
    expect(error.message).toContain("serves API version 1");
    expect(error.message).toContain("requires client ^9.0.0");
    expect(error.message).toContain(`running client is ${CLIENT_VERSION}`);
  });

  test("prefers the highest compatible cached build", async () => {
    const home = await tempDirectory();
    await writeCachedBuild(home, buildFixture("1.0.0"));
    await writeCachedBuild(home, buildFixture("2.0.0", { apiVersion: 2 }));
    await writeCachedBuild(home, buildFixture("1.5.0"));

    const resolved = await resolveUiBuild({ home, env: {} });

    expect(resolved.manifest.version).toBe("1.5.0");
  });

  test("does not fall back when the highest compatible build is corrupted", async () => {
    const home = await tempDirectory();
    await writeCachedBuild(home, buildFixture("1.0.0"));
    await writeCachedBuild(home, buildFixture("1.1.0"));
    await Bun.write(join(home, "ui", "1.1.0", "index.html"), "tampered");

    const error = await failure(resolveUiBuild({ home, env: {} }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("1.1.0");
    expect(error.message).toContain("index.html");
  });

  test("rejects an incompatible build from the source", async () => {
    const home = await tempDirectory();
    const source = startSource(buildFixture("2.0.0", { apiVersion: 2 }));

    const error = await failure(resolveUiBuild({ home, source: source.source }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("build 2.0.0 targets API version 2");
    expect(error.message).toContain("client serves API version 1");
    expect(await exists(join(home, "ui", "2.0.0"))).toBe(false);
  });

  test("requires HTTPS outside loopback", async () => {
    const home = await tempDirectory();

    const error = await failure(
      resolveUiBuild({ home, source: "http://example.com/ui" }),
    );

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("https outside loopback");
  });

  test("never serves a partial download and cleans stale temporary builds", async () => {
    const home = await tempDirectory();
    const build = buildFixture("1.0.0");
    const source = startSource(build, { failFile: "assets/app.js" });

    const error = await failure(resolveUiBuild({ home, source: source.source }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("assets/app.js");
    expect(await exists(join(home, "ui", "1.0.0"))).toBe(false);

    await mkdir(join(home, "ui", ".tmp-stale"), { recursive: true });
    source.state.options.failFile = undefined;

    const resolved = await resolveUiBuild({ home, source: source.source });
    expect(resolved.manifest.version).toBe("1.0.0");
    expect(await exists(join(home, "ui", ".tmp-stale"))).toBe(false);
  });

  test("rejects a file whose size or digest does not match the manifest", async () => {
    const sizeBuild = buildFixture("1.0.0");
    sizeBuild.manifest.files[0] = { ...sizeBuild.manifest.files[0]!, size: 9999 };
    const sizeSource = startSource(sizeBuild);

    const sizeError = await failure(
      resolveUiBuild({ home: await tempDirectory(), source: sizeSource.source }),
    );
    expect(sizeError.message).toContain("has size");

    const digestBuild = buildFixture("1.0.0");
    digestBuild.manifest.files[0] = { ...digestBuild.manifest.files[0]!, sha256: "0".repeat(64) };
    const digestSource = startSource(digestBuild);

    const digestError = await failure(
      resolveUiBuild({ home: await tempDirectory(), source: digestSource.source }),
    );
    expect(digestError.message).toContain("has digest");
  });

  test("rejects manifest paths that escape the build directory", async () => {
    const home = await tempDirectory();
    const build = buildFixture("1.0.0");
    build.manifest.files.push(fileEntry("../escape.txt", "escaped"));
    const source = startSource(build);

    const error = await failure(resolveUiBuild({ home, source: source.source }));

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("safe relative path");
    expect(await exists(join(home, "escape.txt"))).toBe(false);
  });

  test("does not leak source credentials into errors", async () => {
    const home = await tempDirectory();
    const source = startSource(buildFixture("1.0.0"), { manifestStatus: 500 });

    const error = await failure(
      resolveUiBuild({ home, source: `${source.source}?token=supersecret` }),
    );

    expect(error.exitCode).toBe(1);
    expect(error.message).toContain("returned 500");
    expect(error.message).not.toContain("supersecret");
  });
});
