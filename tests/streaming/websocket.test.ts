import { describe, expect, test } from "bun:test";
import { MAX_JSONL_LINE_BYTES } from "../../packages/codecs/src";
import type { StreamEvent } from "../../packages/protocol/src";
import { Assembler, type SummaryPayload } from "../../packages/streaming/src";
import {
  STREAM_SUBPROTOCOL,
  WEBSOCKET_END_FRAME,
  WEBSOCKET_STREAM_PATH,
  handleStreamRequest,
  handleWebSocketRequest,
  streamWebSocketHandler,
} from "../../packages/transports/src";
import {
  encode,
  fixture,
  handlers,
  runHttp,
  runStdio,
} from "./transport-helpers";

interface ServedStream {
  readonly assembler: Assembler;
  readonly server: Bun.Server<
    import("../../packages/transports/src").WebSocketSessionState
  >;
}

/** Один сервер обслуживает NDJSON, SSE и WebSocket на одном порту. */
function serve(): ServedStream {
  const assembler = new Assembler();
  const callbacks = handlers(assembler);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, bunServer) =>
      handleWebSocketRequest(request, bunServer, callbacks) ??
      handleStreamRequest(request, callbacks),
    websocket: streamWebSocketHandler(callbacks),
  });

  return { assembler, server };
}

interface WebSocketRun {
  readonly events: StreamEvent[];
  readonly code: number;
  readonly reason: string;
}

function runWebSocket(
  port: number,
  frames: readonly (string | Uint8Array)[],
  end = true,
): Promise<WebSocketRun> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}${WEBSOCKET_STREAM_PATH}`,
      [STREAM_SUBPROTOCOL],
    );
    const events: StreamEvent[] = [];
    let settled = false;

    socket.addEventListener("message", (message) => {
      if (typeof message.data !== "string") {
        reject(new Error("server sent a binary frame"));
        return;
      }

      events.push(JSON.parse(message.data) as StreamEvent);
    });

    socket.addEventListener("open", () => {
      for (const frame of frames) {
        socket.send(frame);
      }

      if (end) {
        socket.send(WEBSOCKET_END_FRAME);
      }
    });

    socket.addEventListener("close", (event) => {
      settled = true;
      resolve({ events, code: event.code, reason: event.reason });
    });

    socket.addEventListener("error", () => {
      if (!settled) {
        reject(new Error("websocket error"));
      }
    });
  });
}

function errorCode(events: readonly StreamEvent[]): string | undefined {
  const error = events.find((event) => event.type === "stream.error");

  return (error?.payload as { code?: string } | undefined)?.code;
}

describe("websocket session binding", () => {
  test("carries one event per text frame and closes 1000 after summary", async () => {
    const { assembler, server } = serve();

    try {
      const run = await runWebSocket(
        server.port!,
        fixture().map((event) => JSON.stringify(event)),
      );

      expect(run.code).toBe(1000);
      expect(run.events.map((event) => event.type)).toEqual([
        "stream.ready",
        "command.committed",
        "stream.summary",
      ]);
      expect(errorCode(run.events)).toBeUndefined();

      const payload = run.events.at(-1)?.payload as SummaryPayload;
      expect(payload.commands).toEqual([
        {
          commandId: "status",
          name: "status",
          revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        },
      ]);
      expect(payload.pending).toEqual([]);
      expect(assembler.registry.has("status")).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  test("the same fixture over stdio, HTTP, SSE and WebSocket yields the same events", async () => {
    const events = fixture();
    const stdio = await runStdio(events);
    const http = await runHttp(events);
    const sse = await runHttp(events, "text/event-stream");
    const { server } = serve();

    try {
      const ws = await runWebSocket(
        server.port!,
        events.map((event) => JSON.stringify(event)),
      );

      expect(ws.code).toBe(1000);
      expect(ws.events).toEqual(stdio.events);
      expect(ws.events).toEqual(http.events);
      expect(ws.events).toEqual(sse.events);

      const summary = ws.events.at(-1);
      expect(summary?.type).toBe("stream.summary");
      expect((summary?.payload as SummaryPayload).commands).toEqual([
        {
          commandId: "status",
          name: "status",
          revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        },
      ]);
      expect((summary?.payload as SummaryPayload).revisions).toEqual([
        { commandId: "status", revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
      ]);
    } finally {
      await server.stop(true);
    }
  });

  test("rejects a missing or wrong subprotocol with HTTP 400 before upgrade", async () => {
    const { server } = serve();
    const url = `http://127.0.0.1:${server.port}${WEBSOCKET_STREAM_PATH}`;

    try {
      const headersList: Record<string, string>[] = [
        {},
        { "sec-websocket-protocol": "decli.stream.v2" },
      ];

      for (const headers of headersList) {
        const response = await fetch(url, { headers });

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ code: "subprotocol_required" });
      }
    } finally {
      await server.stop(true);
    }
  });
});

describe("websocket frame rejection", () => {
  test("rejects a binary frame with stream.error, summary and close 1003", async () => {
    const { server } = serve();

    try {
      const run = await runWebSocket(server.port!, [new Uint8Array([1, 2, 3])], false);

      expect(run.code).toBe(1003);
      expect(run.events.map((event) => event.type)).toEqual([
        "stream.error",
        "stream.summary",
      ]);
      expect(errorCode(run.events)).toBe("codec_unsupported_construct");
    } finally {
      await server.stop(true);
    }
  });

  test("rejects a malformed frame with stream.error, summary and close 1002", async () => {
    const { server } = serve();

    try {
      const run = await runWebSocket(server.port!, ["not-json"], false);

      expect(run.code).toBe(1002);
      expect(run.events.map((event) => event.type)).toEqual([
        "stream.error",
        "stream.summary",
      ]);
      expect(errorCode(run.events)).toBe("codec_malformed_line");
    } finally {
      await server.stop(true);
    }
  });

  test("rejects an oversized frame with line_too_long and close 1002", async () => {
    const { server } = serve();

    try {
      const run = await runWebSocket(
        server.port!,
        ["x".repeat(MAX_JSONL_LINE_BYTES + 1)],
        false,
      );

      expect(run.code).toBe(1002);
      expect(errorCode(run.events)).toBe("line_too_long");
      expect(run.events.at(-1)?.type).toBe("stream.summary");
    } finally {
      await server.stop(true);
    }
  });

  test("applies no event after a rejected frame", async () => {
    const { assembler, server } = serve();
    const events = fixture();

    try {
      const run = await runWebSocket(
        server.port!,
        ["not-json", JSON.stringify(events[0])],
        false,
      );

      expect(run.code).toBe(1002);
      expect(errorCode(run.events)).toBe("codec_malformed_line");
      // Второй кадр после отказа не дошёл до ассемблера.
      expect(assembler.session.hello).toBeUndefined();
    } finally {
      await server.stop(true);
    }
  });
});
