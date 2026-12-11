import type { StreamEvent } from "@decli/protocol";
import { NDJSON_MEDIA_TYPE, acceptRanges } from "./media";

/** Media type SSE-ответа той же one-way сессии. */
export const SSE_MEDIA_TYPE = "text/event-stream";

/** Имя единственного SSE-события; семантику задаёт конверт, не транспорт. */
export const SSE_EVENT = "decli";

export type StreamEncoding = "ndjson" | "sse";

/** Явный `text/event-stream` в accept выбирает SSE. */
export function acceptsSse(request: Request): boolean {
  return acceptRanges(request.headers.get("accept")).includes(SSE_MEDIA_TYPE);
}

/** NDJSON допустим по умолчанию и по wildcard; остальное — `406`. */
export function acceptsNdjson(request: Request): boolean {
  const values = acceptRanges(request.headers.get("accept"));

  return (
    values.length === 0 ||
    values.includes(NDJSON_MEDIA_TYPE) ||
    values.includes("application/*") ||
    values.includes("*/*")
  );
}

/** Одна запись SSE: `event: decli`, одна строка JSON в `data:`, пустая строка. */
export function encodeSseEvent(event: StreamEvent): string {
  return `event: ${SSE_EVENT}\ndata: ${JSON.stringify(event)}\n\n`;
}
