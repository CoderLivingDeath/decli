import { join } from "node:path";
import { PlatformError, UsageError } from "../platform/errors";
import { UI_API_VERSION, type UiBuild } from "./build-cache";
import type { UiApi } from "./api";
import { allowedHosts, checkHost, checkOrigin, isMutatingMethod } from "./guard";
import { SESSION_HEADER, createSessionToken, tokenMatches } from "./session";
import {
  assetResponse,
  hasFileExtension,
  htmlResponse,
  jsonError,
  jsonResponse,
} from "./static";

export const UI_DEFAULT_HOST = "127.0.0.1";
export const UI_DEFAULT_PORT = 7373;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export function resolveUiHost(value: string): string {
  if (!LOOPBACK_HOSTS.has(value)) {
    throw new UsageError(
      `decli ui binds only to loopback (127.0.0.1, localhost or ::1), refusing '${value}'`,
    );
  }
  return value;
}

export function resolveUiPort(value: string | undefined): number {
  if (value === undefined) {
    return UI_DEFAULT_PORT;
  }
  if (!/^\d+$/.test(value)) {
    throw new UsageError(`invalid --port '${value}': expected an integer 0..65535`);
  }
  const port = Number(value);
  if (port > 65535) {
    throw new UsageError(`invalid --port '${value}': expected an integer 0..65535`);
  }
  return port;
}

export interface UiServerOptions {
  build: UiBuild;
  host?: string;
  port?: number;
  token?: string;
  api?: UiApi;
}

export interface UiServer {
  url: string;
  port: number;
  token: string;
  stop(force?: boolean): void;
}

export interface UiHandlerOptions {
  build: UiBuild;
  token: string;
  indexHtml: string;
  port: () => number;
  api?: UiApi;
}

export function createUiHandler(
  options: UiHandlerOptions,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const host = request.headers.get("host");
    if (!checkHost(host, allowedHosts(options.port()))) {
      return jsonError(403, "forbidden", "unexpected Host header");
    }

    const method = request.method.toUpperCase();
    if (isMutatingMethod(method) && !checkOrigin(request)) {
      return jsonError(403, "forbidden", "unexpected Origin header");
    }

    const pathname = new URL(request.url).pathname;

    if (pathname === "/api/v1" || pathname.startsWith("/api/v1/")) {
      if (!tokenMatches(options.token, request.headers.get(SESSION_HEADER))) {
        return jsonError(401, "unauthorized", "missing or stale session token");
      }
      if (pathname === "/api/v1/health") {
        if (method !== "GET" && method !== "HEAD") {
          return jsonError(405, "method_not_allowed", "method not allowed");
        }
        return jsonResponse({ status: "ok", apiVersion: UI_API_VERSION });
      }
      if (options.api !== undefined) {
        return options.api.handle(request, pathname);
      }
      return jsonError(404, "not_found", "unknown API endpoint");
    }

    if (method !== "GET" && method !== "HEAD") {
      return jsonError(405, "method_not_allowed", "method not allowed");
    }

    if (pathname.startsWith("/assets/")) {
      const asset = await assetResponse(options.build.directory, pathname);
      if (asset !== null) {
        return asset;
      }
      return jsonError(404, "not_found", "asset not found");
    }

    // SPA-роут без расширения отдаёт index.html, отсутствующий файл — нет.
    if (pathname === "/" || !hasFileExtension(pathname)) {
      return htmlResponse(options.indexHtml, options.token);
    }

    return jsonError(404, "not_found", "not found");
  };
}

export async function startUiServer(options: UiServerOptions): Promise<UiServer> {
  const host = resolveUiHost(options.host ?? UI_DEFAULT_HOST);
  const requestedPort = options.port ?? UI_DEFAULT_PORT;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new UsageError(`invalid port '${requestedPort}': expected an integer 0..65535`);
  }

  const token = options.token ?? createSessionToken();
  const indexHtml = await readIndexHtml(options.build);
  const state = { port: requestedPort };

  let server: ReturnType<typeof Bun.serve>;
  let stopped = false;
  const stop = (force = false): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    // Дочерние процессы не должны пережить сервер.
    options.api?.close();
    server.stop(force);
  };

  try {
    server = Bun.serve({
      hostname: host,
      port: requestedPort,
      fetch: createUiHandler({
        build: options.build,
        token,
        indexHtml,
        port: () => state.port,
        ...(options.api !== undefined ? { api: options.api } : {}),
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PlatformError(
      `cannot start decli ui on ${formatHost(host)}:${requestedPort}: ${message}`,
    );
  }

  state.port = server.port ?? requestedPort;
  return {
    url: `http://${formatHost(host)}:${state.port}`,
    port: state.port,
    token,
    stop,
  };
}

async function readIndexHtml(build: UiBuild): Promise<string> {
  const handle = Bun.file(join(build.directory, "index.html"));
  if (!(await handle.exists())) {
    throw new PlatformError(
      `UI build ${build.manifest.version} is corrupted: index.html is missing`,
    );
  }
  return handle.text();
}

function formatHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}
