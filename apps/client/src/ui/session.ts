import { randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_HEADER = "x-decli-session";

// Токен живёт только в памяти процесса: рестарт сервера инвалидирует старые вкладки.
export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function tokenMatches(expected: string, provided: string | null): boolean {
  if (provided === null) {
    return false;
  }
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(provided, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function injectSessionToken(html: string, token: string): string {
  const tag = `<meta name="decli-session" content="${token}">`;
  const head = html.indexOf("</head>");
  if (head === -1) {
    return tag + html;
  }
  return html.slice(0, head) + tag + html.slice(head);
}
