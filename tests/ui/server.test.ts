import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPlatformCommand } from "../../apps/client/src/platform/commands";
import { isPlatformInvocation } from "../../apps/client/src/platform/dispatch";
import { allowedHosts, checkHost, checkOrigin } from "../../apps/client/src/ui/guard";
import {
  createSessionToken,
  injectSessionToken,
  tokenMatches,
} from "../../apps/client/src/ui/session";
import {
  createUiHandler,
  resolveUiHost,
  resolveUiPort,
  startUiServer,
  type UiServer,
} from "../../apps/client/src/ui/server";
import { resolveUiBuild, type UiBuild } from "../../apps/client/src/ui/build-cache";

const INDEX_HTML =
  "<!doctype html><html><head><title>decli</title></head><body><div id=\"root\"></div><script src=\"/assets/app.js\"></script></body></html>";
const APP_JS = "console.log(\"decli-ui\");";
const SECRET = "outside-the-build";

const directories: string[] = [];
const servers: UiServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.stop(true);
  }
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function tempDirectory(prefix = "decli-ui-server-"): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

function digest(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

async function fixtureBuild(directory?: string): Promise<UiBuild> {
  const target = directory ?? (await tempDirectory());
  await mkdir(join(target, "assets"), { recursive: true });
  await Bun.write(join(target, "index.html"), INDEX_HTML);
  await Bun.write(join(target, "assets", "app.js"), APP_JS);

  const manifest = {
    version: "1.0.0",
    apiVersion: 1,
    clientVersion: "^0.1.0",
    files: [
      { path: "index.html", sha256: digest(INDEX_HTML), size: Buffer.byteLength(INDEX_HTML) },
      { path: "assets/app.js", sha256: digest(APP_JS), size: Buffer.byteLength(APP_JS) },
    ],
  };
  await Bun.write(join(target, "manifest.json"), JSON.stringify(manifest));
  return { directory: target, manifest };
}

async function start(build: UiBuild, port = 0): Promise<UiServer> {
  const server = await startUiServer({ build, port });
  servers.push(server);
  return server;
}

function readToken(html: string): string {
  const match = /<meta name="decli-session" content="([^"]+)">/.exec(html);
  if (match === null) {
    throw new Error("the served page has no session meta tag");
  }
  return match[1]!;
}

function request(
  url: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
): Request {
  return new Request(url, init);
}

function handlerFor(build: UiBuild, token: string, port = 7373) {
  return createUiHandler({ build, token, indexHtml: INDEX_HTML, port: () => port });
}

describe("session token", () => {
  test("is random, constant-time comparable and injected once into the page", () => {
    const first = createSessionToken();
    const second = createSessionToken();

    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(43);
    expect(tokenMatches(first, first)).toBe(true);
    expect(tokenMatches(first, second)).toBe(false);
    expect(tokenMatches(first, null)).toBe(false);

    const injected = injectSessionToken(INDEX_HTML, first);
    expect(injected.match(/decli-session/g)).toHaveLength(1);
    expect(injected).toContain(`content="${first}"`);
  });

  test("is served only in the HTML, never in assets or build files", async () => {
    const build = await fixtureBuild();
    const server = await start(build);

    const page = await fetch(`${server.url}/`);
    const token = readToken(await page.text());
    const asset = await fetch(`${server.url}/assets/app.js`);

    expect(tokenMatches(server.token, token)).toBe(true);
    expect(await asset.text()).toBe(APP_JS);
    expect(await Bun.file(join(build.directory, "index.html")).text()).not.toContain(token);
    expect(await Bun.file(join(build.directory, "assets", "app.js")).text()).not.toContain(token);
  });
});

describe("local request protection", () => {
  test("serves the page with a no-store session meta tag", async () => {
    const build = await fixtureBuild();
    const server = await start(build);

    const response = await fetch(`${server.url}/`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(html).toContain(`content="${server.token}"`);
  });

  test("requires the session token on every /api/v1 request", async () => {
    const build = await fixtureBuild();
    const server = await start(build);

    const missing = await fetch(`${server.url}/api/v1/health`);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ error: { code: "unauthorized" } });

    const stale = await fetch(`${server.url}/api/v1/health`, {
      headers: { "X-Decli-Session": createSessionToken() },
    });
    expect(stale.status).toBe(401);

    const ok = await fetch(`${server.url}/api/v1/health`, {
      headers: { "X-Decli-Session": server.token },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "ok", apiVersion: 1 });
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });

  test("rejects a stale token after the server restarts", async () => {
    const build = await fixtureBuild();
    const first = await start(build);
    const port = first.port;
    const oldToken = first.token;
    first.stop(true);
    servers.splice(servers.indexOf(first), 1);

    const second = await start(build, port);
    expect(second.port).toBe(port);
    expect(second.token).not.toBe(oldToken);

    const stale = await fetch(`${second.url}/api/v1/health`, {
      headers: { "X-Decli-Session": oldToken },
    });
    expect(stale.status).toBe(401);

    const fresh = await fetch(`${second.url}/api/v1/health`, {
      headers: { "X-Decli-Session": second.token },
    });
    expect(fresh.status).toBe(200);
  });

  test("allows only loopback Host headers", () => {
    const allowed = allowedHosts(7373);

    expect(checkHost("127.0.0.1:7373", allowed)).toBe(true);
    expect(checkHost("localhost:7373", allowed)).toBe(true);
    expect(checkHost("[::1]:7373", allowed)).toBe(true);
    expect(checkHost("evil.example:7373", allowed)).toBe(false);
    expect(checkHost("127.0.0.1:7374", allowed)).toBe(false);
    expect(checkHost(null, allowed)).toBe(false);
  });

  test("returns 403 for a foreign Host before routing", async () => {
    const build = await fixtureBuild();
    const handler = handlerFor(build, createSessionToken());

    const response = await handler(
      request("http://127.0.0.1:7373/", { headers: { host: "evil.example:7373" } }),
    );

    expect(response.status).toBe(403);
  });

  test("requires an exact same-origin Origin for mutating methods", async () => {
    const build = await fixtureBuild();
    const token = createSessionToken();
    const handler = handlerFor(build, token);
    const url = "http://127.0.0.1:7373/api/v1/installs";
    const base = { host: "127.0.0.1:7373", "x-decli-session": token };

    const missing = await handler(request(url, { method: "POST", headers: base }));
    expect(missing.status).toBe(403);

    const foreign = await handler(
      request(url, {
        method: "POST",
        headers: { ...base, origin: "http://evil.example" },
      }),
    );
    expect(foreign.status).toBe(403);

    const crossSite = await handler(
      request(url, {
        method: "POST",
        headers: {
          ...base,
          origin: "http://127.0.0.1:7373",
          "sec-fetch-site": "cross-site",
        },
      }),
    );
    expect(crossSite.status).toBe(403);

    const sameOrigin = await handler(
      request(url, {
        method: "POST",
        headers: { ...base, origin: "http://127.0.0.1:7373" },
      }),
    );
    expect(sameOrigin.status).toBe(404);
  });

  test("lets a GET request without Origin through and never emits CORS headers", async () => {
    const build = await fixtureBuild();
    const token = createSessionToken();
    const handler = handlerFor(build, token);
    const get = await handler(request("http://127.0.0.1:7373/api/v1/health", {
      headers: { host: "127.0.0.1:7373", "x-decli-session": token },
    }));
    const options = await handler(request("http://127.0.0.1:7373/api/v1/health", {
      method: "OPTIONS",
      headers: { host: "127.0.0.1:7373", "x-decli-session": token },
    }));

    expect(get.status).toBe(200);
    expect(options.status).toBe(405);
    for (const response of [get, options]) {
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("access-control-allow-credentials")).toBeNull();
      expect(response.headers.get("access-control-allow-methods")).toBeNull();
    }
  });

  test("checks Origin against the request Host", () => {
    const same = request("http://127.0.0.1:7373/api/v1/installs", {
      method: "POST",
      headers: { host: "127.0.0.1:7373", origin: "http://127.0.0.1:7373" },
    });
    const missing = request("http://127.0.0.1:7373/api/v1/installs", {
      method: "POST",
      headers: { host: "127.0.0.1:7373" },
    });

    expect(checkOrigin(same)).toBe(true);
    expect(checkOrigin(missing)).toBe(false);
  });
});

describe("static UI build", () => {
  test("serves a verified build cached under DECLI_HOME", async () => {
    const home = await tempDirectory();
    await fixtureBuild(join(home, "ui", "1.0.0"));

    const build = await resolveUiBuild({ home, env: {} });
    const server = await start(build);
    const page = await fetch(`${server.url}/`);

    expect(build.manifest.version).toBe("1.0.0");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(`content="${server.token}"`);
    expect(await (await fetch(`${server.url}/assets/app.js`)).text()).toBe(APP_JS);
  });

  test("serves the index and assets with security headers", async () => {
    const build = await fixtureBuild();
    const server = await start(build);

    const index = await fetch(`${server.url}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toContain("text/html");
    expect(index.headers.get("cache-control")).toBe("no-store");

    const asset = await fetch(`${server.url}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    expect(asset.headers.get("x-content-type-options")).toBe("nosniff");
    expect(asset.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(asset.headers.get("content-security-policy")).not.toContain("*");
    expect(await asset.text()).toBe(APP_JS);
  });

  test("rejects traversal outside the build and does not mask missing assets", async () => {
    const build = await fixtureBuild();
    const parent = join(build.directory, "..");
    await writeFile(join(parent, "decli-secret.txt"), SECRET);
    const handler = handlerFor(build, createSessionToken());
    const host = { host: "127.0.0.1:7373" };

    for (const pathname of [
      "/assets/..%2fdecli-secret.txt",
      "/assets/%2e%2e%2fdecli-secret.txt",
      "/assets/..%5cdecli-secret.txt",
      "/assets/%2e%2e%5cdecli-secret.txt",
    ]) {
      const response = await handler(request(`http://127.0.0.1:7373${pathname}`, { headers: host }));
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain(SECRET);
    }

    const missing = await handler(request("http://127.0.0.1:7373/assets/missing.js", { headers: host }));
    expect(missing.status).toBe(404);

    const missingPath = await handler(request("http://127.0.0.1:7373/missing.js", { headers: host }));
    expect(missingPath.status).toBe(404);
  });

  test("falls back to index.html only for extension-less paths", async () => {
    const build = await fixtureBuild();
    const handler = handlerFor(build, createSessionToken());
    const headers = { host: "127.0.0.1:7373" };

    const route = await handler(request("http://127.0.0.1:7373/apps/demo", { headers }));
    expect(route.status).toBe(200);
    expect(await route.text()).toContain(`id="root"`);

    const assetPath = await handler(request("http://127.0.0.1:7373/apps/demo.json", { headers }));
    expect(assetPath.status).toBe(404);
  });
});

describe("ui command", () => {
  test("is a platform verb unless a file with that name exists", async () => {
    const directory = await tempDirectory();
    expect(isPlatformInvocation("ui", directory)).toBe(true);

    await Bun.write(join(directory, "ui"), "{}");
    expect(isPlatformInvocation("ui", directory)).toBe(false);
  });

  test("prints usage for --help", async () => {
    const home = await tempDirectory();
    let stdout = "";
    let stderr = "";

    const code = await runPlatformCommand("ui", ["--help"], {
      env: { DECLI_HOME: home },
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("usage: decli ui");
    expect(stdout).toContain("--port");
  });

  test("refuses a non-loopback host with code 2", async () => {
    const home = await tempDirectory();
    let stderr = "";

    const code = await runPlatformCommand("ui", ["--host", "0.0.0.0"], {
      env: { DECLI_HOME: home },
      stdout: { write: () => {} },
      stderr: { write: (chunk) => { stderr += chunk; } },
    });

    expect(code).toBe(2);
    expect(stderr).toContain("loopback");
    expect(stderr).toContain("0.0.0.0");
  });

  test("parses defaults and rejects invalid ports", () => {
    expect(resolveUiHost("127.0.0.1")).toBe("127.0.0.1");
    expect(resolveUiHost("localhost")).toBe("localhost");
    expect(resolveUiHost("::1")).toBe("::1");
    expect(resolveUiPort(undefined)).toBe(7373);
    expect(resolveUiPort("8080")).toBe(8080);
    expect(resolveUiPort("0")).toBe(0);
    expect(() => resolveUiHost("192.168.1.10")).toThrow(/loopback/);
    expect(() => resolveUiPort("-1")).toThrow(/port/);
    expect(() => resolveUiPort("70000")).toThrow(/port/);
    expect(() => resolveUiPort("abc")).toThrow(/port/);
  });
});
