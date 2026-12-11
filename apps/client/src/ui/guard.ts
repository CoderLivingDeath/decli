const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

// DNS rebinding: чужое имя, резолвящееся в 127.0.0.1, не пройдёт по Host.
export function allowedHosts(port: number): Set<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

export function checkHost(host: string | null, allowed: Set<string>): boolean {
  return host !== null && allowed.has(host.toLowerCase());
}

// Origin сверяется точно с Host: запрос с чужой страницы не пройдёт.
export function checkOrigin(request: Request): boolean {
  if (request.headers.get("sec-fetch-site")?.toLowerCase() === "cross-site") {
    return false;
  }
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  return origin !== null && host !== null && origin.toLowerCase() === `http://${host.toLowerCase()}`;
}
