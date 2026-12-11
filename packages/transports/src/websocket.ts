import { MAX_JSONL_LINE_BYTES } from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";
import type { HttpStreamSession, HttpStreamOptions } from "./http";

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
  readonly code: "codec_unsupported_construct" | "codec_malformed_line" | "line_too_long";
  readonly closeCode: 1002 | 1003;
  /** Номер кадра, считая с единицы. */
  readonly frame: number;

  constructor(
    message: string,
    code: WebSocketFrameError["code"],
    closeCode: WebSocketFrameError["closeCode"],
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

/**
 * Апгрейдит `GET /v1/streams/ws` в сессию того же потокового протокола.
 * Возвращает `undefined` для чужого пути, чтобы вызывающий мог передать
 * запрос другому обработчику. Сабпротокол обязателен: без него (или с
 * другим) ответ — `400` до upgrade.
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

/**
 * Обработчики Bun.serve для WebSocket-сессии: один текстовый кадр — одно
 * событие, пустой кадр — конец потока, после summary соединение закрывается
 * кодом `1000`. Реконнект, resume и вторая сессия на соединении не поддержаны.
 */
export function streamWebSocketHandler(
  options: HttpStreamOptions,
): Bun.WebSocketHandler<WebSocketSessionState> {
  const send = (ws: Bun.ServerWebSocket<WebSocketSessionState>, event: StreamEvent): void => {
    const state = ws.data;

    if (state.closed || state.gate.signal.aborted) {
      return;
    }

    if (ws.send(JSON.stringify(event)) === 0) {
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

    if (typeof message !== "string") {
      await fail(
        ws,
        new WebSocketFrameError(
          "binary frames are not supported",
          "codec_unsupported_construct",
          1003,
          state.frames + 1,
        ),
      );
      return;
    }

    if (message === WEBSOCKET_END_FRAME) {
      await finish(ws, 1000, "stream complete");
      return;
    }

    state.frames += 1;
    const frame = state.frames;

    if (Buffer.byteLength(message, "utf8") > MAX_JSONL_LINE_BYTES) {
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

    try {
      value = JSON.parse(message);
    } catch {
      await fail(
        ws,
        new WebSocketFrameError("invalid JSON", "codec_malformed_line", 1002, frame),
      );
      return;
    }

    try {
      await options.onEvent(value, frame, state.session);
    } catch (error) {
      await fail(ws, error);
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
