import type { StreamEvent } from "@decli/protocol";

/** Media type SSE-ответа той же one-way сессии. */
export const SSE_MEDIA_TYPE = "text/event-stream";

/** Имя единственного SSE-события; семантику задаёт конверт, не транспорт. */
export const SSE_EVENT = "decli";

export type StreamEncoding = "ndjson" | "sse";

function ranges(request: Request): string[] {
  const header = request.headers.get("accept");

  if (header === null || header.trim() === "") {
    return [];
  }

  return header
    .split(",")
    .map((item) => item.split(";")[0]?.trim().toLowerCase() ?? "");
}

/** Явный `text/event-stream` в accept выбирает SSE. */
export function acceptsSse(request: Request): boolean {
  return ranges(request).includes(SSE_MEDIA_TYPE);
}

/** NDJSON допустим по умолчанию и по wildcard; остальное — `406`. */
export function acceptsNdjson(request: Request): boolean {
  const values = ranges(request);

  return (
    values.length === 0 ||
    values.includes("application/x-ndjson") ||
    values.includes("application/*") ||
    values.includes("*/*")
  );
}

/** Одна запись SSE: `event: decli`, одна строка JSON в `data:`, пустая строка. */
export function encodeSseEvent(event: StreamEvent): string {
  return `event: ${SSE_EVENT}\ndata: ${JSON.stringify(event)}\n\n`;
}
