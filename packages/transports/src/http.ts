import {
  decodeStream,
  encodeEvent,
  encodeJsonl,
  type CodecName,
} from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";
import { assertCodecAnnounced } from "./announcement";
import {
  CBOR_SEQ_MEDIA_TYPE,
  NDJSON_MEDIA_TYPE,
  YAML_MEDIA_TYPE,
  codecFromAccept,
  codecFromContentType,
} from "./media";
import { SSE_MEDIA_TYPE, acceptsSse, encodeSseEvent } from "./sse";

/** Путь one-way HTTP-привязки потока. */
export const HTTP_STREAM_PATH = "/v1/streams";

/** Формат тела ответа: JSONL/NDJSON, SSE, CBOR или YAML. */
export type HttpStreamEncoding = "ndjson" | "sse" | CodecName;

const MODE_HEADER = "x-decli-stream-mode";
const DEFAULT_MODE = "one-way";

/**
 * Контекст одного HTTP-сеанса.
 * `signal` прерывается при разрыве соединения или отмене чтения ответа.
 */
export interface HttpStreamSession {
  readonly signal: AbortSignal;
  /** Пишет результат в формате ответа (NDJSON, SSE, CBOR или YAML); после разрыва ничего не пишет. */
  write(event: StreamEvent): Promise<void>;
}

export interface HttpStreamOptions {
  /** Путь обработчика; по умолчанию `/v1/streams`. */
  readonly path?: string;
  /** Получает событие по мере разбора; результаты пишет через `session.write`. */
  readonly onEvent: (
    value: unknown,
    position: number,
    session: HttpStreamSession,
  ) => void | Promise<void>;
  /** Вызывается после чистого EOF входящего тела. */
  readonly onEnd?: (session: HttpStreamSession) => void | Promise<void>;
  /** Вызывается при ошибке чтения или разбора события; затем сеанс завершается. */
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

function streamMode(request: Request): string {
  const raw = request.headers.get(MODE_HEADER)?.trim().toLowerCase() ?? "";
  return raw === "" ? DEFAULT_MODE : raw;
}

/**
 * Выбирает формат ответа: SSE при явном `text/event-stream`, затем кодек
 * из `accept`, иначе NDJSON (включая отсутствие заголовка и wildcard).
 */
function responseEncoding(request: Request): HttpStreamEncoding | undefined {
  if (acceptsSse(request)) {
    return "sse";
  }

  const codec = codecFromAccept(request.headers.get("accept"));

  if (codec === undefined) {
    return undefined;
  }

  return codec === "jsonl" ? "ndjson" : codec;
}

function responseContentType(encoding: HttpStreamEncoding): string {
  switch (encoding) {
    case "sse":
      return `${SSE_MEDIA_TYPE}; charset=utf-8`;
    case "cbor":
      return CBOR_SEQ_MEDIA_TYPE;
    case "yaml":
      return `${YAML_MEDIA_TYPE}; charset=utf-8`;
    case "ndjson":
      return `${NDJSON_MEDIA_TYPE}; charset=utf-8`;
    default:
      throw new Error(`unsupported response encoding ${String(encoding)}`);
  }
}

/** Проверяет запрос до чтения тела; возвращает JSON-ответ при отказе. */
function rejectRequest(
  request: Request,
  path: string,
): { response: Response } | { codec: CodecName; encoding: HttpStreamEncoding } {
  if (new URL(request.url).pathname !== path) {
    return { response: jsonError(404, "not_found", `unknown path, expected ${path}`) };
  }

  if (request.method.toUpperCase() !== "POST") {
    return {
      response: jsonError(405, "method_not_allowed", "streams accept POST only", {
        allow: "POST",
      }),
    };
  }

  const codec = codecFromContentType(request.headers.get("content-type"));

  if (codec === undefined) {
    return {
      response: jsonError(
        415,
        "unsupported_media_type",
        `Content-Type must be ${NDJSON_MEDIA_TYPE}, ${CBOR_SEQ_MEDIA_TYPE} or ${YAML_MEDIA_TYPE}`,
      ),
    };
  }

  if (streamMode(request) !== DEFAULT_MODE) {
    return {
      response: jsonError(
        400,
        "mode_unsupported",
        "only the one-way stream mode is supported",
      ),
    };
  }

  if (request.body === null) {
    return {
      response: jsonError(400, "invalid_request", "request body must be a stream"),
    };
  }

  const encoding = responseEncoding(request);

  if (encoding === undefined) {
    return {
      response: jsonError(
        406,
        "not_acceptable",
        `Accept must allow ${SSE_MEDIA_TYPE}, ${NDJSON_MEDIA_TYPE}, ${CBOR_SEQ_MEDIA_TYPE} or ${YAML_MEDIA_TYPE}`,
      ),
    };
  }

  return { codec, encoding };
}

function encodeResult(event: StreamEvent, encoding: HttpStreamEncoding): Uint8Array {
  switch (encoding) {
    case "sse":
      return new TextEncoder().encode(encodeSseEvent(event));
    case "ndjson":
      return new TextEncoder().encode(encodeJsonl(event));
    case "cbor":
      return encodeEvent(event, { codec: "cbor" });
    case "yaml":
      return encodeEvent(event, { codec: "yaml" });
    default:
      throw new Error(`unsupported response encoding ${String(encoding)}`);
  }
}

function streamBody(
  request: Request,
  options: HttpStreamOptions,
  codec: CodecName,
  encoding: HttpStreamEncoding,
): ReadableStream<Uint8Array> {
  const gate = new AbortController();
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
        controller.enqueue(encodeResult(event, encoding));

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
    let reader: { cancel(): Promise<void> } | undefined;
    let release: (() => void) | undefined;
    let failure: unknown;
    const abort = (): void => {
      gate.abort();
      void reader?.cancel().catch(() => undefined);
    };
    stop = abort;

    if (request.signal.aborted) {
      abort();
    } else {
      request.signal.addEventListener("abort", abort);
    }

    const chunks = async function* (): AsyncGenerator<Uint8Array> {
      const local = (request.body as ReadableStream<Uint8Array>).getReader();
      reader = local;
      release = () => local.releaseLock();

      try {
        while (!gate.signal.aborted) {
          const { done, value } = await local.read();

          if (done) {
            break;
          }

          yield value;
        }
      } finally {
        try {
          await local.cancel();
        } catch {
          // читатель уже закрыт или отменён
        }
      }
    };

    let checked = false;

    try {
      for await (const event of decodeStream(chunks(), { codec })) {
        if (gate.signal.aborted) {
          break;
        }

        if (!checked) {
          assertCodecAnnounced(event.value, codec);
          checked = true;
        }

        await options.onEvent(event.value, event.position, session);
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
            // ошибка обработчика не должна превращать поток в HTML
          }
        }

        if (options.onEnd !== undefined) {
          try {
            await options.onEnd(session);
          } catch {
            // поток всё равно закрывается, чтобы клиент получил ответ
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
 * Отвечает на `POST /v1/streams` потоком результатов.
 * Тело запроса — события производителя в кодеке из `content-type`
 * (`application/x-ndjson`, `application/cbor-seq`, `application/yaml`),
 * тело ответа — кодек из `accept` или SSE. Несовместимый `accept` — `406`,
 * чужой content type — `415` до чтения тела.
 * Режим `one-way` единственный; `duplex` отклоняется до чтения тела.
 */
export function handleStreamRequest(
  request: Request,
  options: HttpStreamOptions,
): Response {
  const checked = rejectRequest(request, options.path ?? HTTP_STREAM_PATH);

  if ("response" in checked) {
    return checked.response;
  }

  return new Response(
    streamBody(request, options, checked.codec, checked.encoding),
    {
      status: 200,
      headers: {
        "content-type": responseContentType(checked.encoding),
        "cache-control": "no-store",
        vary: "accept, content-type",
        "x-content-type-options": "nosniff",
      },
    },
  );
}
