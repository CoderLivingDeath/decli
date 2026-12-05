import { loadConfig } from "./config";
import { createDb, checkDatabase, migrationsCurrent } from "./db";
import { bootstrapAdminToken, authenticate, hasPermission } from "./auth";
import { listPackages, getPackage, getVersion, getArchivePath } from "./catalog";
import { HttpError } from "./errors";
import { publishPackage } from "./publish";
import { canWriteDataDir } from "./store";

const config = loadConfig(process.env, { requireAdminToken: true });
const sql = createDb(config.databaseUrl);
await bootstrapAdminToken(sql, config.adminToken!);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function failure(error: HttpError): Response {
  return json({ error: { code: error.code, message: error.message } }, error.status);
}

async function ready(): Promise<Response> {
  try {
    await checkDatabase(sql);
    const current = await migrationsCurrent(sql);
    const writable = await canWriteDataDir(config.dataDir);
    if (!current || !writable) {
      return json({ status: "unavailable", reason: current ? "storage" : "migrations" }, 503);
    }
    return json({ status: "ok" });
  } catch {
    return json({ status: "unavailable", reason: "database" }, 503);
  }
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const segments = url.pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeURIComponent(segment));

  if (request.method === "GET" && segments.length === 1 && segments[0] === "healthz") {
    return json({ status: "ok" });
  }

  if (request.method === "GET" && segments.length === 1 && segments[0] === "readyz") {
    return ready();
  }

  if (segments[0] !== "v1" || segments[1] !== "packages") {
    return json({ error: { code: "not_found", message: "route not found" } }, 404);
  }

  if (request.method === "GET" && segments.length === 2) {
    const query = url.searchParams.get("q") ?? "";
    return json({ packages: await listPackages(sql, query) });
  }

  if (request.method === "GET" && segments.length === 3) {
    const name = segments[2]!;
    const details = await getPackage(sql, name);
    if (details === null) {
      return json({ error: { code: "not_found", message: `package ${name} not found` } }, 404);
    }
    return json(details);
  }

  if (request.method === "GET" && segments.length === 4) {
    const name = segments[2]!;
    const version = segments[3]!;
    const details = await getVersion(sql, name, version);
    if (details === null) {
      return json(
        { error: { code: "not_found", message: `${name}@${version} not found` } },
        404,
      );
    }
    return json({ name, ...details });
  }

  if (request.method === "GET" && segments.length === 5 && segments[4] === "download") {
    const name = segments[2]!;
    const version = segments[3]!;
    const archive = await getArchivePath(sql, name, version);
    if (archive === null) {
      return json(
        { error: { code: "not_found", message: `${name}@${version} not found` } },
        404,
      );
    }
    const file = Bun.file(archive.path);
    if (!(await file.exists())) {
      return json(
        { error: { code: "not_found", message: `archive for ${name}@${version} is missing` } },
        404,
      );
    }
    return new Response(file, {
      headers: {
        "content-type": "application/gzip",
        "content-length": String(file.size),
        "x-decli-digest": archive.digest,
        "cache-control": "no-store",
      },
    });
  }

  if (request.method === "POST" && segments.length === 2) {
    const token = await authenticate(sql, request.headers.get("authorization"));
    if (token === null) {
      return json({ error: { code: "unauthorized", message: "missing or invalid token" } }, 401);
    }
    if (!hasPermission(token, "publish")) {
      return json({ error: { code: "forbidden", message: "publish permission required" } }, 403);
    }

    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength === 0) {
      return json({ error: { code: "invalid_archive", message: "empty package body" } }, 400);
    }
    if (bytes.byteLength > config.maxPackageBytes) {
      return json({ error: { code: "payload_too_large", message: "package body is too large" } }, 413);
    }

    const published = await publishPackage(sql, config, bytes);
    return json(published, 201);
  }

  return json({ error: { code: "not_found", message: "route not found" } }, 404);
}

const server = Bun.serve({
  port: config.port,
  maxRequestBodySize: config.maxPackageBytes,
  async fetch(request) {
    try {
      return await handle(request);
    } catch (error) {
      if (error instanceof HttpError) {
        return failure(error);
      }
      console.error("registry request failed", error);
      return json({ error: { code: "internal_error", message: "internal server error" } }, 500);
    }
  },
});

console.log(`decli registry listening on ${server.url}`);

function shutdown(): void {
  server.stop(true);
  void sql.close();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
