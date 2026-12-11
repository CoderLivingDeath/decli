import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveUiBuild } from "../../apps/client/src/ui/build-cache";
import {
  ApiError,
  SESSION_HEADER,
  SESSION_META,
  createApiClient,
  errorFromBody,
  pollRun,
  readSessionToken,
  type ApiClient,
  type RunState,
  type SessionRoot,
} from "../../apps/client-web/src/api";
import {
  UI_API_VERSION,
  createManifest,
  writeManifest,
} from "../../apps/client-web/scripts/manifest";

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
  const directory = await mkdtemp(join(tmpdir(), "decli-client-web-"));
  directories.push(directory);
  return directory;
}

function sha256(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

function sessionRoot(content: string | null): SessionRoot {
  return {
    querySelector: (selector) =>
      selector === SESSION_META
        ? {
            getAttribute: (name) => (name === "content" ? content : null),
          }
        : null,
  };
}

interface Recorded {
  url: string;
  init: RequestInit;
}

function recordingClient(response: () => Response | Promise<Response>): {
  client: ApiClient;
  requests: Recorded[];
} {
  const requests: Recorded[] = [];
  const client = createApiClient({
    token: "token-123",
    fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
      requests.push({ url: String(input), init });
      return response();
    }) as unknown as typeof fetch,
  });
  return { client, requests };
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the request to fail");
}

const running: RunState = {
  id: "run-1",
  status: "running",
  stdout: "",
  stderr: "",
  exitCode: null,
  truncated: false,
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: null,
};

const succeeded: RunState = {
  ...running,
  status: "succeeded",
  stdout: "done\n",
  exitCode: 0,
  finishedAt: "2026-01-01T00:00:01.000Z",
};

describe("session token", () => {
  test("reads the token from the decli-session meta tag", () => {
    expect(readSessionToken(sessionRoot(" abc "))).toBe("abc");
  });

  test("returns null when the tag is absent or empty", () => {
    expect(readSessionToken(sessionRoot(null))).toBeNull();
    expect(readSessionToken(sessionRoot(""))).toBeNull();
  });
});

describe("error envelope", () => {
  test("reads code and message from the API envelope", () => {
    expect(
      errorFromBody({ error: { code: "unauthorized", message: "missing token" } }, 401),
    ).toEqual({ code: "unauthorized", message: "missing token" });
  });

  test("falls back to the status for a non-envelope body", () => {
    expect(errorFromBody("not json", 502)).toEqual({
      code: "http_error",
      message: "request failed with status 502",
    });
  });
});

describe("API client", () => {
  test("sends the session header and encodes the catalogue query", async () => {
    const { client, requests } = recordingClient(() =>
      Response.json({ apps: [], registry: { status: "ok" } }),
    );

    const catalogue = await client.catalogue("de mo");

    expect(catalogue.registry.status).toBe("ok");
    expect(requests[0]!.url).toBe("/api/v1/apps?q=de%20mo");
    expect(new Headers(requests[0]!.init.headers).get(SESSION_HEADER)).toBe("token-123");
  });

  test("posts form values unchanged to start a run", async () => {
    const { client, requests } = recordingClient(() => Response.json({ runId: "run-1" }));

    await client.startRun({
      app: "demo",
      version: "1.0.0",
      command: "greet",
      values: { args: { name: "Ada" }, options: { loud: true, tag: ["x", "y"] } },
    });

    const request = requests[0]!;
    expect(request.url).toBe("/api/v1/runs");
    expect(request.init.method).toBe("POST");
    expect(new Headers(request.init.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(request.init.body))).toEqual({
      app: "demo",
      version: "1.0.0",
      command: "greet",
      values: { args: { name: "Ada" }, options: { loud: true, tag: ["x", "y"] } },
    });
  });

  test("throws ApiError with the JSON envelope code and message", async () => {
    const { client } = recordingClient(
      () =>
        new Response(
          JSON.stringify({ error: { code: "unauthorized", message: "missing or stale session token" } }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
    );

    const error = await rejection(client.app("demo"));

    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthorized");
    expect(error.message).toBe("missing or stale session token");
  });
});

describe("run polling", () => {
  test("polls until the terminal status and reports each state", async () => {
    const states = [running, running, succeeded];
    let index = 0;
    const client = {
      run: async () => states[index++]!,
    } as Pick<ApiClient, "run">;
    const seen: RunState[] = [];
    const delays: number[] = [];

    const final = await pollRun(client, "run-1", {
      intervalMs: 25,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
      onUpdate: (state) => seen.push(state),
    });

    expect(final).toBe(succeeded);
    expect(seen.map((state) => state.status)).toEqual(["running", "running", "succeeded"]);
    expect(delays).toEqual([25, 25]);
  });
});

describe("build manifest", () => {
  test("lists index.html and assets with SHA-256 and sizes", async () => {
    const directory = await tempDirectory();
    await mkdir(join(directory, "assets"));
    await Bun.write(join(directory, "index.html"), "<!doctype html><title>decli ui</title>");
    await Bun.write(join(directory, "assets", "app.js"), "console.log('decli ui');");

    const manifest = await createManifest(directory, "0.1.0");

    expect(manifest.version).toBe("0.1.0");
    expect(manifest.apiVersion).toBe(UI_API_VERSION);
    expect(manifest.clientVersion).toBe("^0.1.0");
    expect(manifest.files.map((file) => file.path)).toEqual(["assets/app.js", "index.html"]);
    expect(manifest.files.find((file) => file.path === "index.html")).toEqual({
      path: "index.html",
      sha256: sha256("<!doctype html><title>decli ui</title>"),
      size: Buffer.byteLength("<!doctype html><title>decli ui</title>"),
    });
  });

  test("writes manifest.json without including itself", async () => {
    const directory = await tempDirectory();
    await Bun.write(join(directory, "index.html"), "<html></html>");

    await writeManifest(directory, "0.1.0");
    const written = (await Bun.file(join(directory, "manifest.json")).json()) as {
      files: Array<{ path: string }>;
    };

    expect(written.files.map((file) => file.path)).toEqual(["index.html"]);
  });

  test("produces a manifest that resolveUiBuild accepts", async () => {
    const directory = await tempDirectory();
    await mkdir(join(directory, "assets"));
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
        return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
      },
    });
    servers.push(server);

    const home = await tempDirectory();
    const build = await resolveUiBuild({
      home,
      source: `http://127.0.0.1:${server.port}`,
    });

    expect(build.manifest.version).toBe("0.1.0");
    expect(build.manifest.apiVersion).toBe(UI_API_VERSION);
    expect(await Bun.file(join(build.directory, "index.html")).text()).toContain("decli ui");
  });
});
