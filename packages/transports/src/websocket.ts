import {
  CodecError,
  MAX_JSONL_LINE_BYTES,
  decodeStream,
  encodeCbor,
  encodeEvent,
  encodeJsonl,
  encodeYaml,
  type CodecName,
} from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";
import { assertCodecAnnounced } from "./announcement";
import type { HttpStreamSession, HttpStreamOptions } from "./http";
import {
  CBOR_SEQ_MEDIA_TYPE,
  NDJSON_MEDIA_TYPE,
  YAML_MEDIA_TYPE,
  codecFromAccept,
  codecFromContentType,
} from "./media";

/** Путь WebSocket-привязки той же one-way сессии. */
export const WEBSOCKET_STREAM_PATH = "/v1/streams/ws";

/** Единственный поддерживаемый сабпротокол сессии. */
export const STREAM_SUBPROTOCOL = "decli.stream.v1";

/** Предел буфера отправки: при переполнении сессия закрывается, а не теряет события. */
export const WEBSOCKET_BACKPRESSURE_LIMIT = 1024 * 1024;

/**
 * Пустой текстовый кадр завершает события производителя: у WebSocket нет
 * half-close, поэтому без него сервер не знает, когда отдавать summary.
 */
export const WEBSOCKET_END_FRAME = "";

/** Отказ кадра до сборки: код совпадает с кодеком, код закрытия — с design 07. */
export class WebSocketFrameError extends Error {
  readonly code: string;
  readonly closeCode: 1002 | 1003;
  /** Номер кадра, считая с единицы. */
  readonly frame: number;

  constructor(
    message: string,
    code: string,
    closeCode: 1002 | 1003,
    frame: number,
  ) {
    super(`frame ${frame}: ${message}`);
    this.name = "WebSocketFrameError";
    this.code = code;
    this.closeCode = closeCode;
    this.frame = frame;
  }
}

/** Состояние одной сессии; `data` живёт ровно один upgrade. */
export interface WebSocketSessionState {
  readonly gate: AbortController;
  session: HttpStreamSession;
  frames: number;
  closed: boolean;
  finished: boolean;
  queue: Promise<void>;
  readonly requestCodec: CodecName;
  readonly responseCodec: CodecName;
  codecChecked: boolean;
}

function jsonError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function subprotocol(request: Request): boolean {
  return (request.headers.get("sec-websocket-protocol") ?? "")
    .split(",")
    .map((value) => value.trim())
    .includes(STREAM_SUBPROTOCOL);
}

function requestCodec(request: Request): CodecName | undefined {
  const header = request.headers.get("content-type");

  if (header === null || header.trim() === "") {
    return "jsonl";
  }

  return codecFromContentType(header);
}

/**
 * Апгрейдит `GET /v1/streams/ws` в сессию того же потокового протокола.
 * Кодек производителя выбирается `content-type`, кодек результатов — `accept`;
 * без заголовков обе стороны остаются JSONL. Возвращает `undefined` для чужого
 * пути, чтобы вызывающий мог передать запрос другому обработчику.
 * Сабпротокол обязателен: без него (или с другим) ответ — `400` до upgrade.
 */
export function handleWebSocketRequest(
  request: Request,
  server: Bun.Server<WebSocketSessionState>,
  options: HttpStreamOptions,
): Response | undefined {
  if (new URL(request.url).pathname !== (options.path ?? WEBSOCKET_STREAM_PATH)) {
    return undefined;
  }

  if (request.method.toUpperCase() !== "GET") {
    return jsonError(405, "method_not_allowed", "websocket streams accept GET only");
  }

  if (!subprotocol(request)) {
    return jsonError(
      400,
      "subprotocol_required",
      `Sec-WebSocket-Protocol must include ${STREAM_SUBPROTOCOL}`,
    );
  }

  const incoming = requestCodec(request);

  if (incoming === undefined) {
    return jsonError(
      415,
      "unsupported_media_type",
      `Content-Type must be ${NDJSON_MEDIA_TYPE}, ${CBOR_SEQ_MEDIA_TYPE} or ${YAML_MEDIA_TYPE}`,
    );
  }

  const outgoing = codecFromAccept(request.headers.get("accept"));

  if (outgoing === undefined) {
    return jsonError(
      406,
      "not_acceptable",
      `Accept must allow ${NDJSON_MEDIA_TYPE}, ${CBOR_SEQ_MEDIA_TYPE} or ${YAML_MEDIA_TYPE}`,
    );
  }

  const gate = new AbortController();
  const state: WebSocketSessionState = {
    gate,
    session: {
      get signal(): AbortSignal {
        return gate.signal;
      },
      write(event: StreamEvent): Promise<void> {
        return Promise.resolve();
      },
    },
    frames: 0,
    closed: false,
    finished: false,
    queue: Promise.resolve(),
    requestCodec: incoming,
    responseCodec: outgoing,
    codecChecked: false,
  };

  const upgraded = server.upgrade(request, {
    data: state,
    headers: { "sec-websocket-protocol": STREAM_SUBPROTOCOL },
  });

  if (!upgraded) {
    return jsonError(400, "upgrade_failed", "websocket upgrade failed");
  }

  return undefined;
}

function outgoingFrame(event: StreamEvent, codec: CodecName): string | Uint8Array {
  switch (codec) {
    case "jsonl":
      return encodeJsonl(event);
    case "cbor":
      return encodeCbor(event);
    case "yaml":
      return new TextDecoder().decode(encodeYaml(event));
  }
}

function frameBytes(message: string | Buffer): Uint8Array {
  return typeof message === "string"
    ? new TextEncoder().encode(message)
    : new Uint8Array(message);
}

async function* oneChunk(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

async function singleEvent(
  bytes: Uint8Array,
  codec: CodecName,
  frame: number,
): Promise<unknown> {
  const events: unknown[] = [];

  for await (const event of decodeStream(oneChunk(bytes), { codec })) {
    events.push(event.value);
  }

  if (events.length !== 1) {
    throw new WebSocketFrameError(
      "frame must contain exactly one event",
      codec === "cbor" ? "codec_malformed_item" : "codec_malformed_document",
      1002,
      frame,
    );
  }

  return events[0];
}

/**
 * Обработчики Bun.serve для WebSocket-сессии: один кадр — одно событие,
 * пустой текстовый кадр — конец потока, после summary соединение закрывается
 * кодом `1000`. JSONL-кадр — текстовая строка JSON; CBOR — бинарный кадр;
 * YAML — текст. Реконнект, resume и вторая сессия на соединении не поддержаны.
 */
export function streamWebSocketHandler(
  options: HttpStreamOptions,
): Bun.WebSocketHandler<WebSocketSessionState> {
  const send = (
    ws: Bun.ServerWebSocket<WebSocketSessionState>,
    event: StreamEvent,
  ): void => {
    const state = ws.data;

    if (state.closed || state.gate.signal.aborted) {
      return;
    }

    if (ws.send(outgoingFrame(event, state.responseCodec)) === 0) {
      // Событие потеряно бы при переполнении буфера: закрываем, не притворяясь успехом.
      state.closed = true;
      state.gate.abort();
      ws.close(1011, "backpressure");
    }
  };

  const finish = async (
    ws: Bun.ServerWebSocket<WebSocketSessionState>,
    code: number,
    reason: string,
  ): Promise<void> => {
    const state = ws.data;

    if (state.finished) {
      return;
    }

    state.finished = true;

    try {
      await options.onEnd?.(state.session);
    } finally {
      if (!state.closed) {
        state.closed = true;
        ws.close(code, reason);
      }
    }
  };

  const fail = async (
    ws: Bun.ServerWebSocket<WebSocketSessionState>,
    error: unknown,
  ): Promise<void> => {
    const state = ws.data;

    if (state.finished) {
      return;
    }

    state.finished = true;

    try {
      await options.onError?.(error, state.session);
      await options.onEnd?.(state.session);
    } finally {
      if (!state.closed) {
        state.closed = true;
        const closeCode = error instanceof WebSocketFrameError ? error.closeCode : 1011;
        ws.close(closeCode, closeCode === 1011 ? "stream failed" : "stream rejected");
      }
    }
  };

  const handle = async (
    ws: Bun.ServerWebSocket<WebSocketSessionState>,
    message: string | Buffer,
  ): Promise<void> => {
    const state = ws.data;

    if (state.finished || state.closed || state.gate.signal.aborted) {
      return;
    }

    const frame = state.frames + 1;

    if (typeof message !== "string" && state.requestCodec === "jsonl") {
      await fail(
        ws,
        new WebSocketFrameError(
          "binary frames are not supported",
          "codec_unsupported_construct",
          1003,
          frame,
        ),
      );
      return;
    }

    if (typeof message === "string" && message === WEBSOCKET_END_FRAME) {
      await finish(ws, 1000, "stream complete");
      return;
    }

    state.frames += 1;

    const bytes = frameBytes(message);

    if (bytes.length > MAX_JSONL_LINE_BYTES) {
      await fail(
        ws,
        new WebSocketFrameError(
          `frame exceeds ${MAX_JSONL_LINE_BYTES} bytes`,
          "line_too_long",
          1002,
          frame,
        ),
      );
      return;
    }

    let value: unknown;

    if (state.requestCodec === "jsonl") {
      try {
        value = JSON.parse(message as string);
      } catch {
        await fail(
          ws,
          new WebSocketFrameError("invalid JSON", "codec_malformed_line", 1002, frame),
        );
        return;
      }
    } else {
      try {
        value = await singleEvent(bytes, state.requestCodec, frame);
      } catch (error) {
        await fail(
          ws,
          error instanceof CodecError
            ? new WebSocketFrameError(error.message, error.code, 1002, frame)
            : error,
        );
        return;
      }
    }

    try {
      if (!state.codecChecked) {
        assertCodecAnnounced(value, state.requestCodec);
        state.codecChecked = true;
      }

      await options.onEvent(value, frame, state.session);
    } catch (error) {
      await fail(
        ws,
        error instanceof CodecError
          ? new WebSocketFrameError(error.message, error.code, 1002, frame)
          : error,
      );
    }
  };

  return {
    maxPayloadLength: MAX_JSONL_LINE_BYTES * 2,
    backpressureLimit: WEBSOCKET_BACKPRESSURE_LIMIT,
    open(ws) {
      const state = ws.data;
      state.session = {
        get signal(): AbortSignal {
          return state.gate.signal;
        },
        write(event: StreamEvent): Promise<void> {
          send(ws, event);
          return Promise.resolve();
        },
      };
    },
    message(ws, message) {
      const state = ws.data;
      const next = state.queue.then(() => handle(ws, message));
      state.queue = next.catch(() => undefined);
      return next;
    },
    close(ws) {
      const state = ws.data;
      state.closed = true;
      state.gate.abort();
    },
  };
}
