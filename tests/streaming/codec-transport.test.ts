import { describe, expect, test } from "bun:test";
import { Writable } from "node:stream";
import {
  type CodecName,
  decodeStream,
  encodeEvent,
  encodeJsonl,
} from "../../packages/codecs/src";
import type { StreamEvent } from "../../packages/protocol/src";
import { Assembler } from "../../packages/streaming/src";
import {
  STREAM_SUBPROTOCOL,
  WEBSOCKET_END_FRAME,
  WEBSOCKET_STREAM_PATH,
  handleStreamRequest,
  handleWebSocketRequest,
  runStreamSession,
  streamWebSocketHandler,
  type WebSocketSessionState,
} from "../../packages/transports/src";
import { decode, fixture, handlers, runStdio } from "./transport-helpers";
import { readCodecBytes } from "../codecs/helpers";

const STREAM_PATH = "/v1/streams";
const CONTENT_TYPES: Record<CodecName, string> = {
  jsonl: "application/x-ndjson",
  cbor: "application/cbor-seq",
  yaml: "application/yaml",
};

class MemoryBytes extends Writable {
  readonly chunks: Buffer[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    callback();
  }

  bytes(): Uint8Array {
    return new Uint8Array(Buffer.concat(this.chunks));
  }
}

function announce(events: readonly StreamEvent[], ...codecs: CodecName[]): StreamEvent[] {
  return events.map((event) => {
    if (event.type !== "stream.hello") {
      return event;
    }

    const payload = event.payload as {
      streamId: string;
      protocolVersion: string;
      capabilities: string[];
    };

    return {
      ...event,
      payload: {
        ...payload,
        capabilities: [
          ...payload.capabilities,
          ...codecs.filter((codec) => codec !== "jsonl").map((codec) => `codec.${codec}`),
        ],
      },
    };
  });
}

function encodeStream(events: readonly StreamEvent[], codec: CodecName): Uint8Array {
  const parts = events.map((event) => encodeEvent(event, { codec }));
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }

  return bytes;
}

async function decodeStreamEvents(
  bytes: Uint8Array,
  codec: CodecName,
): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];

  for await (const event of decodeStream(
    (async function* () {
      yield bytes;
    })(),
    { codec },
  )) {
    events.push(event.value as StreamEvent);
  }

  return events;
}

interface HttpRun {
  readonly assembler: Assembler;
  readonly response: Response;
  readonly body: Uint8Array;
}

async function sendHttp(
  events: readonly StreamEvent[],
  requestCodec: CodecName,
  accept?: string,
): Promise<HttpRun> {
  const assembler = new Assembler();
  const callbacks = handlers(assembler);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => handleStreamRequest(request, callbacks),
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.port}${STREAM_PATH}`, {
      method: "POST",
      headers: {
        "content-type": CONTENT_TYPES[requestCodec],
        ...(accept === undefined ? {} : { accept }),
      },
      body: encodeStream(events, requestCodec),
    });

    return {
      assembler,
      response,
      body: new Uint8Array(await response.arrayBuffer()),
    };
  } finally {
    await server.stop(true);
  }
}

async function baseline(): Promise<StreamEvent[]> {
  return (await runStdio(fixture())).events;
}

describe("http codec selection", () => {
  test("decodes application/cbor-seq and application/yaml", async () => {
    for (const codec of ["cbor", "yaml"] as const) {
      const events = announce(fixture(), codec);
      const expected = (await runStdio(events)).events;
      const run = await sendHttp(events, codec);

      expect(run.response.status).toBe(200);
      expect(run.response.headers.get("content-type")).toBe(
        "application/x-ndjson; charset=utf-8",
      );
      expect(decode(new TextDecoder().decode(run.body))).toEqual(expected);
      expect(run.assembler.exitCode).toBe(0);
    }
  });

  test("encodes the response from Accept for cbor and yaml", async () => {
    const expected = await baseline();

    for (const codec of ["cbor", "yaml"] as const) {
      const run = await sendHttp(fixture(), "jsonl", CONTENT_TYPES[codec]);

      expect(run.response.status).toBe(200);
      expect(run.response.headers.get("content-type")).toBe(
        codec === "cbor" ? CONTENT_TYPES.cbor : `${CONTENT_TYPES.yaml}; charset=utf-8`,
      );
      expect(await decodeStreamEvents(run.body, codec)).toEqual(expected);
    }
  });

  test("rejects an unsupported body codec with 415 before reading it", async () => {
    let handled = 0;
    const response = handleStreamRequest(
      new Request(`http://localhost${STREAM_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/cbor" },
        body: "x",
      }),
      { onEvent: () => void (handled += 1) },
    );

    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ code: "unsupported_media_type" });
    expect(handled).toBe(0);
  });

  test("rejects an unacceptable response codec with 406", async () => {
    let handled = 0;
    const response = handleStreamRequest(
      new Request(`http://localhost${STREAM_PATH}`, {
        method: "POST",
        headers: { "content-type": CONTENT_TYPES.jsonl, accept: "application/json" },
        body: "",
      }),
      { onEvent: () => void (handled += 1) },
    );

    expect(response.status).toBe(406);
    expect(await response.json()).toMatchObject({ code: "not_acceptable" });
    expect(handled).toBe(0);
  });

  test("turns a malformed CBOR fixture into stream.error and summary", async () => {
    const assembler = new Assembler();
    const callbacks = handlers(assembler);
    const response = handleStreamRequest(
      new Request(`http://localhost${STREAM_PATH}`, {
        method: "POST",
        headers: { "content-type": CONTENT_TYPES.cbor },
        body: readCodecBytes("malformed-tag.cbor"),
      }),
      callbacks,
    );
    const events = decode(await response.text());

    expect(response.status).toBe(200);
    expect(events.map((event) => event.type)).toEqual([
      "stream.error",
      "stream.summary",
    ]);
    expect(events[0]?.payload).toMatchObject({ code: "codec_unsupported_item" });
    expect(assembler.error?.code).toBe("codec_unsupported_item");
    expect(assembler.exitCode).toBe(2);
  });

  test("rejects an unannounced codec before applying the handshake", async () => {
    for (const codec of ["cbor", "yaml"] as const) {
      const run = await sendHttp(fixture(), codec);
      const events = decode(new TextDecoder().decode(run.body));

      expect(run.response.status).toBe(200);
      expect(events.map((event) => event.type)).toEqual([
        "stream.error",
        "stream.summary",
      ]);
      expect(events[0]?.payload).toMatchObject({ code: "codec_not_announced" });
      expect(run.assembler.error?.code).toBe("codec_not_announced");
      expect(run.assembler.session.hello).toBeUndefined();
      expect(run.assembler.exitCode).toBe(2);
    }
  });
});

describe("stdio codec selection", () => {
  test("reads and writes a CBOR or YAML session", async () => {
    for (const codec of ["cbor", "yaml"] as const) {
      const events = announce(fixture(), codec);
      const expected = (await runStdio(events)).events;
      const output = new MemoryBytes();
      const code = await runStreamSession({
        input: (await import("node:stream")).Readable.from([
          encodeStream(events, codec),
        ]),
        output,
        diagnostics: new MemoryBytes(),
        codec,
      });

      expect(code).toBe(0);
      expect(await decodeStreamEvents(output.bytes(), codec)).toEqual(expected);
    }
  });

  test("rejects an unannounced CBOR session with code 2", async () => {
    const output = new MemoryBytes();
    const code = await runStreamSession({
      input: (await import("node:stream")).Readable.from([encodeStream(fixture(), "cbor")]),
      output,
      diagnostics: new MemoryBytes(),
      codec: "cbor",
    });

    const events = await decodeStreamEvents(output.bytes(), "cbor");

    expect(code).toBe(2);
    expect(events.map((event) => event.type)).toEqual([
      "stream.error",
      "stream.summary",
    ]);
    expect((events[0]?.payload as { code?: string }).code).toBe("codec_not_announced");
  });
});

interface SocketRun {
  readonly events: StreamEvent[];
  readonly code: number;
}

function socketBytes(data: unknown): Uint8Array {
  if (typeof data === "string") {
    return new TextEncoder().encode(data);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }

  throw new Error("unsupported websocket frame");
}

function runSocket(
  port: number,
  frames: readonly Uint8Array[],
  headers: Record<string, string>,
): Promise<SocketRun> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}${WEBSOCKET_STREAM_PATH}`,
      { protocol: STREAM_SUBPROTOCOL, headers },
    );
    const chunks: Uint8Array[] = [];
    let settled = false;

    socket.addEventListener("message", (message) => {
      chunks.push(socketBytes(message.data));
    });

    socket.addEventListener("open", () => {
      for (const frame of frames) {
        socket.send(frame);
      }

      socket.send(WEBSOCKET_END_FRAME);
    });

    socket.addEventListener("close", (event) => {
      settled = true;
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const bytes = new Uint8Array(total);
      let offset = 0;

      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }

      void decodeStreamEvents(bytes, "cbor")
        .then((events) => resolve({ events, code: event.code }))
        .catch(reject);
    });

    socket.addEventListener("error", () => {
      if (!settled) {
        reject(new Error("websocket error"));
      }
    });
  });
}

describe("websocket codec selection", () => {
  test("rejects unsupported content-type and accept before upgrade", async () => {
    const assembler = new Assembler();
    const callbacks = handlers(assembler);
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, bunServer) =>
        handleWebSocketRequest(request, bunServer, callbacks),
      websocket: streamWebSocketHandler(callbacks),
    });
    const url = `http://127.0.0.1:${server.port}${WEBSOCKET_STREAM_PATH}`;

    try {
      const media = await fetch(url, {
        headers: {
          "sec-websocket-protocol": STREAM_SUBPROTOCOL,
          "content-type": "application/cbor",
        },
      });
      expect(media.status).toBe(415);

      const accept = await fetch(url, {
        headers: {
          "sec-websocket-protocol": STREAM_SUBPROTOCOL,
          accept: "application/json",
        },
      });
      expect(accept.status).toBe(406);
    } finally {
      await server.stop(true);
    }
  });

  test("carries one CBOR event per binary frame", async () => {
    const assembler = new Assembler();
    const callbacks = handlers(assembler);
    const server = Bun.serve<WebSocketSessionState>({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, bunServer) =>
        handleWebSocketRequest(request, bunServer, callbacks),
      websocket: streamWebSocketHandler(callbacks),
    });

    try {
      const events = announce(fixture(), "cbor");
      const frames = events.map((event) => encodeEvent(event, { codec: "cbor" }));
      const run = await runSocket(server.port!, frames, {
        "content-type": CONTENT_TYPES.cbor,
        accept: CONTENT_TYPES.cbor,
      });

      expect(run.code).toBe(1000);
      expect(run.events).toEqual((await runStdio(events)).events);
      expect(run.events.at(-1)?.type).toBe("stream.summary");
    } finally {
      await server.stop(true);
    }
  });
});
