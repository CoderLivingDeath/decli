import { resolve, sep } from "node:path";
import { injectSessionToken } from "./session";

export const UI_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export const UI_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": UI_CSP,
  "Referrer-Policy": "no-referrer",
};

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
};

export function htmlResponse(indexHtml: string, token: string): Response {
  return new Response(injectSessionToken(indexHtml, token), {
    headers: {
      ...UI_SECURITY_HEADERS,
      "Content-Type": CONTENT_TYPES.html!,
      "Cache-Control": "no-store",
    },
  });
}

// Раздаются только файлы внутри assets/: выход за каталог сборки — 404.
export async function assetResponse(directory: string, pathname: string): Promise<Response | null> {
  let relative: string;
  try {
    relative = decodeURIComponent(pathname.slice("/assets/".length));
  } catch {
    return null;
  }
  if (!isSafePath(relative)) {
    return null;
  }

  const assetsRoot = resolve(directory, "assets");
  const file = resolve(assetsRoot, ...relative.split("/"));
  if (!file.startsWith(`${assetsRoot}${sep}`)) {
    return null;
  }

  const handle = Bun.file(file);
  if (!(await handle.exists())) {
    return null;
  }

  return new Response(await handle.arrayBuffer(), {
    headers: {
      ...UI_SECURITY_HEADERS,
      "Content-Type": contentType(file),
      "Cache-Control": "public, max-age=3600",
    },
  });
}

export function hasFileExtension(pathname: string): boolean {
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return last.includes(".");
}

export function jsonError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: {
      ...UI_SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      ...UI_SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function isSafePath(relative: string): boolean {
  if (relative.length === 0 || relative.includes("\\") || relative.includes("\0") || relative.startsWith("/")) {
    return false;
  }
  return relative
    .split("/")
    .every((segment) => segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes(":"));
}

function contentType(file: string): string {
  const dot = file.lastIndexOf(".");
  const extension = dot === -1 ? "" : file.slice(dot + 1).toLowerCase();
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}
