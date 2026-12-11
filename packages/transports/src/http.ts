import { JsonlDecoder, encodeJsonl } from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";
import {
  SSE_MEDIA_TYPE,
  acceptsNdjson,
  acceptsSse,
  encodeSseEvent,
  type StreamEncoding,
} from "./sse";

/** Путь one-way HTTP-привязки потока. */
export const HTTP_STREAM_PATH = "/v1/streams";

const NDJSON = "application/x-ndjson";
const MODE_HEADER = "x-decli-stream-mode";
const DEFAULT_MODE = "one-way";

/**
 * Контекст одного HTTP-сеанса.
 * `signal` прерывается при разрыве соединения или отмене чтения ответа.
 */
export interface HttpStreamSession {
  readonly signal: AbortSignal;
  /** Пишет результат в формате ответа (NDJSON или SSE); после разрыва ничего не пишет. */
  write(event: StreamEvent): Promise<void>;
}

export interface HttpStreamOptions {
  /** Путь обработчика; по умолчанию `/v1/streams`. */
  readonly path?: string;
  /** Получает событие по мере разбора; результаты пишет через `session.write`. */
  readonly onEvent: (
    value: unknown,
    line: number,
    session: HttpStreamSession,
  ) => void | Promise<void>;
  /** Вызывается после чистого EOF входящего тела. */
  readonly onEnd?: (session: HttpStreamSession) => void | Promise<void>;
  /** Вызывается при ошибке чтения или разбора строки; затем сеанс завершается. */
  readonly onError?: (error: unknown, session: HttpStreamSession) => void | Promise<void>;
}

function jsonError(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ code, message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function mediaType(request: Request): string {
  return (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function streamMode(request: Request): string {
  const raw = request.headers.get(MODE_HEADER)?.trim().toLowerCase() ?? "";
  return raw === "" ? DEFAULT_MODE : raw;
}

/**
 * Выбирает формат ответа из `accept`: SSE при явном `text/event-stream`,
 * иначе NDJSON (включая отсутствие заголовка и wildcard).
 */
function responseEncoding(request: Request): StreamEncoding | undefined {
  if (acceptsSse(request)) {
    return "sse";
  }

  return acceptsNdjson(request) ? "ndjson" : undefined;
}

/** Проверяет запрос до чтения тела; возвращает JSON-ответ при отказе. */
function rejectRequest(request: Request, path: string): Response | undefined {
  if (new URL(request.url).pathname !== path) {
    return jsonError(404, "not_found", `unknown path, expected ${path}`);
  }

  if (request.method.toUpperCase() !== "POST") {
    return jsonError(405, "method_not_allowed", "streams accept POST only", {
      allow: "POST",
    });
  }

  if (mediaType(request) !== NDJSON) {
    return jsonError(
      415,
      "unsupported_media_type",
      `Content-Type must be ${NDJSON}`,
    );
  }

  if (streamMode(request) !== DEFAULT_MODE) {
    return jsonError(400, "mode_unsupported", "only the one-way stream mode is supported");
  }

  if (request.body === null) {
    return jsonError(400, "invalid_request", "request body must be an NDJSON stream");
  }

  if (responseEncoding(request) === undefined) {
    return jsonError(
      406,
      "not_acceptable",
      `Accept must allow ${SSE_MEDIA_TYPE} or ${NDJSON}`,
    );
  }

  return undefined;
}

function streamBody(
  request: Request,
  options: HttpStreamOptions,
  encoding: StreamEncoding,
): ReadableStream<Uint8Array> {
  const gate = new AbortController();
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let stop: (() => void) | undefined;
  let closed = false;

  const close = (): void => {
    if (closed) {
      return;
    }

    closed = true;

    try {
      controller?.close();
    } catch {
      // поток уже отменён клиентом
    }
  };

  const session: HttpStreamSession = {
    get signal(): AbortSignal {
      return gate.signal;
    },
    async write(event: StreamEvent): Promise<void> {
      if (gate.signal.aborted || closed || controller === undefined) {
        return;
      }

      try {
        controller.enqueue(
          encoder.encode(encoding === "sse" ? encodeSseEvent(event) : encodeJsonl(event)),
        );

        // SSE закрывает ответ сразу после summary; дальнейшие записи отбрасываются.
        if (encoding === "sse" && event.type === "stream.summary") {
          close();
          stop?.();
        }
      } catch {
        gate.abort();
      }
    },
  };

  async function ingest(): Promise<void> {
    let cancel: (() => Promise<void>) | undefined;
    let release: (() => void) | undefined;
    let failure: unknown;
    const abort = (): void => {
      gate.abort();
      void cancel?.().catch(() => undefined);
    };
    stop = abort;
    const decoder = new JsonlDecoder({
      onEvent: async (value, line) => {
        if (gate.signal.aborted) {
          return;
        }

        await options.onEvent(value, line, session);
      },
    });

    if (request.signal.aborted) {
      abort();
    } else {
      request.signal.addEventListener("abort", abort);
    }

    try {
      const reader = request.body!.getReader();
      cancel = () => reader.cancel();
      release = () => reader.releaseLock();

      while (!gate.signal.aborted) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        await decoder.push(value);
      }

      if (!gate.signal.aborted) {
        await decoder.end();
      }
    } catch (error) {
      failure = error;
    } finally {
      stop = undefined;
      request.signal.removeEventListener("abort", abort);

      if (!gate.signal.aborted) {
        if (failure !== undefined && options.onError !== undefined) {
          try {
            await options.onError(failure, session);
          } catch {
            // ошибка обработчика не должна превращать NDJSON в HTML
          }
        }

        if (options.onEnd !== undefined) {
          try {
            await options.onEnd(session);
          } catch {
            // поток всё равно закрывается, чтобы клиент получил NDJSON
          }
        }
      }

      try {
        release?.();
      } catch {
        // читатель уже освобождён отменой
      }

      close();
    }
  }

  return new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      void ingest();
    },
    cancel() {
      gate.abort();
      stop?.();
    },
  });
}

/**
 * Отвечает на `POST /v1/streams` потоковым NDJSON или SSE.
 * Тело запроса — события производителя, тело ответа — результаты.
 * SSE выбирается заголовком `accept: text/event-stream`; остальные
 * допустимые `accept` получают NDJSON, несовместимый — `406`.
 * Режим `one-way` единственный; `duplex` отклоняется до чтения тела.
 */
export function handleStreamRequest(
  request: Request,
  options: HttpStreamOptions,
): Response {
  const rejection = rejectRequest(request, options.path ?? HTTP_STREAM_PATH);

  if (rejection !== undefined) {
    return rejection;
  }

  const encoding = responseEncoding(request) ?? "ndjson";

  return new Response(streamBody(request, options, encoding), {
    status: 200,
    headers: {
      "content-type": `${encoding === "sse" ? SSE_MEDIA_TYPE : NDJSON}; charset=utf-8`,
      "cache-control": "no-store",
      vary: "accept",
      "x-content-type-options": "nosniff",
    },
  });
}
