import {
  assignTokenGroup,
  createGroup,
  createTokenProvider,
  hasPermission,
  issueToken,
  listGroups,
  listTokens,
  normalizeGroupName,
  normalizePermissions,
  removeTokenGroup,
  revokeToken,
  type AuthProvider,
  type AuthToken,
} from "./auth";
import {
  getArchivePath,
  getPackage,
  getVersion,
  listPackages,
} from "./catalog";
import type { RegistryConfig } from "./config";
import { checkDatabase, migrationsCurrent, type Database } from "./db";
import { HttpError } from "./errors";
import { archiveManifestDigest } from "./package";
import { publishPackage } from "./publish";
import { createArchiveStorage } from "./store";
import { handleWeb } from "./web";

export interface RegistryContext {
  sql: Database;
  config: RegistryConfig;
  auth?: AuthProvider;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function failure(error: HttpError): Response {
  return json({ error: { code: error.code, message: error.message } }, error.status);
}

async function ready(context: RegistryContext): Promise<Response> {
  try {
    await checkDatabase(context.sql);
    const current = await migrationsCurrent(context.sql);
    const writable = await createArchiveStorage(
      context.config.dataDir,
      context.config.storage,
    ).canWrite();
    if (!current || !writable) {
      return json({ status: "unavailable", reason: current ? "storage" : "migrations" }, 503);
    }
    return json({ status: "ok" });
  } catch {
    return json({ status: "unavailable", reason: "database" }, 503);
  }
}

export function createRegistryHandler(
  context: RegistryContext,
): (request: Request) => Promise<Response> {
  const { sql, config } = context;
  const auth = context.auth ?? createTokenProvider(sql);

  async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
    try {
      const body = await request.json();
      return body !== null && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  async function requireAdmin(request: Request): Promise<AuthToken | Response> {
    const token = await auth.authenticate(request.headers.get("authorization"));
    if (token === null) {
      return json({ error: { code: "unauthorized", message: "missing or invalid token" } }, 401);
    }
    if (!hasPermission(token, "admin")) {
      return json({ error: { code: "forbidden", message: "admin permission required" } }, 403);
    }
    return token;
  }

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const segments = url.pathname
      .split("/")
      .filter((segment) => segment.length > 0)
      .map((segment) => decodeURIComponent(segment));

    if (request.method === "GET" && segments.length === 1 && segments[0] === "healthz") {
      return json({ status: "ok" });
    }

    if (request.method === "GET" && segments.length === 1 && segments[0] === "readyz") {
      return ready(context);
    }

    const web = await handleWeb(request, { sql, config, auth });
    if (web !== null) {
      return web;
    }

    if (segments[0] === "v1" && segments[1] === "tokens") {
      const admin = await requireAdmin(request);
      if (admin instanceof Response) {
        return admin;
      }

      if (request.method === "GET" && segments.length === 2) {
        return json({ tokens: await listTokens(sql) });
      }

      if (request.method === "POST" && segments.length === 2) {
        const payload = await jsonBody(request);
        if (payload === null) {
          return json(
            { error: { code: "invalid_request", message: "request body must be JSON" } },
            400,
          );
        }
        const name = typeof payload.name === "string" ? payload.name.trim() : "";
        if (name.length === 0) {
          return json({ error: { code: "invalid_request", message: "name is required" } }, 400);
        }
        const permissions = normalizePermissions(payload.permissions);
        if (permissions === null) {
          return json(
            {
              error: {
                code: "invalid_request",
                message: "permissions must be a non-empty array of publish or admin",
              },
            },
            400,
          );
        }
        return json(await issueToken(sql, { name, permissions }), 201);
      }

      if (request.method === "POST" && segments.length === 4 && segments[3] === "revoke") {
        const id = segments[2]!;
        const revoked = /^\d+$/.test(id) ? await revokeToken(sql, id) : null;
        if (revoked === null) {
          return json({ error: { code: "not_found", message: `token ${id} not found` } }, 404);
        }
        return json(revoked);
      }

      if (request.method === "POST" && segments.length === 4 && segments[3] === "groups") {
        const id = segments[2]!;
        const payload = await jsonBody(request);
        const group = normalizeGroupName(payload?.group);
        if (group === null) {
          return json(
            { error: { code: "invalid_request", message: "group name is required" } },
            400,
          );
        }
        const assigned = /^\d+$/.test(id) ? await assignTokenGroup(sql, id, group) : false;
        if (!assigned) {
          return json(
            { error: { code: "not_found", message: `token ${id} or group ${group} not found` } },
            404,
          );
        }
        return json({ tokenId: id, group });
      }

      if (
        request.method === "POST" &&
        segments.length === 6 &&
        segments[3] === "groups" &&
        segments[5] === "remove"
      ) {
        const id = segments[2]!;
        const group = normalizeGroupName(segments[4]);
        const removed =
          group !== null && /^\d+$/.test(id) ? await removeTokenGroup(sql, id, group) : false;
        if (!removed) {
          return json(
            { error: { code: "not_found", message: `token ${id} group ${segments[4]} not found` } },
            404,
          );
        }
        return json({ tokenId: id, group, removed: true });
      }

      return json({ error: { code: "not_found", message: "route not found" } }, 404);
    }

    if (segments[0] === "v1" && segments[1] === "groups") {
      const admin = await requireAdmin(request);
      if (admin instanceof Response) {
        return admin;
      }

      if (request.method === "GET" && segments.length === 2) {
        return json({ groups: await listGroups(sql) });
      }

      if (request.method === "POST" && segments.length === 2) {
        const payload = await jsonBody(request);
        if (payload === null) {
          return json(
            { error: { code: "invalid_request", message: "request body must be JSON" } },
            400,
          );
        }
        const name = normalizeGroupName(payload.name);
        if (name === null) {
          return json(
            {
              error: {
                code: "invalid_request",
                message: "name must be 1-64 characters of letters, digits, dot, dash or underscore",
              },
            },
            400,
          );
        }
        const permissions = normalizePermissions(payload.permissions);
        if (permissions === null) {
          return json(
            {
              error: {
                code: "invalid_request",
                message: "permissions must be a non-empty array of publish or admin",
              },
            },
            400,
          );
        }
        const group = await createGroup(sql, { name, permissions });
        if (group === null) {
          return json({ error: { code: "conflict", message: `group ${name} already exists` } }, 409);
        }
        return json(group, 201);
      }

      return json({ error: { code: "not_found", message: "route not found" } }, 404);
    }

    if (segments[0] !== "v1" || segments[1] !== "packages") {
      return json({ error: { code: "not_found", message: "route not found" } }, 404);
    }

    if (request.method === "GET" && segments.length === 2) {
      const query = url.searchParams.get("q") ?? "";
      const token = await auth.authenticate(request.headers.get("authorization"));
      return json({
        packages: await listPackages(sql, query, { includeInternal: token !== null }),
      });
    }

    if (request.method === "GET" && segments.length === 3) {
      const name = segments[2]!;
      const token = await auth.authenticate(request.headers.get("authorization"));
      const details = await getPackage(sql, name, { includeInternal: token !== null });
      if (details === null) {
        return json({ error: { code: "not_found", message: `package ${name} not found` } }, 404);
      }
      return json(details);
    }

    if (request.method === "GET" && segments.length === 4) {
      const name = segments[2]!;
      const version = segments[3]!;
      const token = await auth.authenticate(request.headers.get("authorization"));
      const details = await getVersion(sql, name, version, { includeInternal: token !== null });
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
      const token = await auth.authenticate(request.headers.get("authorization"));
      const archive = await getArchivePath(sql, name, version, {
        includeInternal: token !== null,
      });
      if (archive === null) {
        return json(
          { error: { code: "not_found", message: `${name}@${version} not found` } },
          404,
        );
      }
      const bytes = await createArchiveStorage(config.dataDir, config.storage).read(
        archive.path,
      );
      if (bytes === null) {
        return json(
          { error: { code: "not_found", message: `archive for ${name}@${version} is missing` } },
          404,
        );
      }
      let actualDigest: string;
      try {
        actualDigest = await archiveManifestDigest(bytes);
      } catch {
        return json(
          { error: { code: "archive_corrupt", message: `archive for ${name}@${version} is unreadable` } },
          500,
        );
      }
      if (actualDigest !== archive.digest) {
        return json(
          {
            error: {
              code: "archive_digest_mismatch",
              message: `archive for ${name}@${version} does not match its digest`,
            },
          },
          500,
        );
      }
      return new Response(bytes, {
        headers: {
          "content-type": "application/gzip",
          "content-length": String(bytes.byteLength),
          "x-decli-digest": archive.digest,
          "cache-control": "no-store",
        },
      });
    }

    if (request.method === "POST" && segments.length === 2) {
      const token = await auth.authenticate(request.headers.get("authorization"));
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
        return json(
          { error: { code: "payload_too_large", message: "package body is too large" } },
          413,
        );
      }

      const published = await publishPackage(sql, config, bytes);
      return json(published, 201);
    }

    return json({ error: { code: "not_found", message: "route not found" } }, 404);
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      return await route(request);
    } catch (error) {
      if (error instanceof HttpError) {
        return failure(error);
      }
      console.error("registry request failed", error);
      return json({ error: { code: "internal_error", message: "internal server error" } }, 500);
    }
  };
}
