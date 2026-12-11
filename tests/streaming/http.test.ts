import { describe, expect, test } from "bun:test";
import { Readable, Writable } from "node:stream";
import type { StreamEvent } from "../../packages/protocol/src";
import { Assembler, type SummaryPayload } from "../../packages/streaming/src";
import {
  StdioTransport,
  handleStreamRequest,
  type HttpStreamSession,
} from "../../packages/transports/src";

const URL = "http://localhost/v1/streams";
const NDJSON = "application/x-ndjson";

const SCRIPT = "export function run(): number {\n  return 0;\n}\n";

class MemoryWritable extends Writable {
  readonly chunks: string[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(chunk.toString());
    callback();
  }

  text(): string {
    return this.chunks.join("");
  }
}

function fixture(): StreamEvent[] {
  return [
    {
      seq: 1,
      type: "stream.hello",
      id: "hello-1",
      payload: {
        streamId: "stream-1",
        protocolVersion: "1.0.0",
        capabilities: [],
      },
    },
    {
      seq: 2,
      type: "cli.create",
      id: "cli-1",
      payload: { name: "demo", description: "Demo CLI" },
    },
    {
      seq: 3,
      type: "command.create",
      id: "command-1",
      payload: { commandId: "status", spec: { description: "Show status" } },
    },
    {
      seq: 4,
      type: "script.create",
      id: "script-1",
      payload: { commandId: "status", scriptId: "main", language: "ts" },
    },
    {
      seq: 5,
      type: "script.append",
      id: "append-1",
      payload: { commandId: "status", scriptId: "main", chunk: SCRIPT },
    },
    {
      seq: 6,
      type: "script.seal",
      id: "seal-1",
      payload: { commandId: "status", scriptId: "main" },
    },
    {
      seq: 7,
      type: "command.bind",
      id: "bind-1",
      payload: {
        commandId: "status",
        handler: { scriptId: "main", export: "run" },
      },
    },
    {
      seq: 8,
      type: "command.commit",
      id: "commit-1",
      payload: { commandId: "status" },
    },
  ];
}

function encode(events: readonly StreamEvent[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

function decode(text: string): StreamEvent[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);
}

function request(body?: string, headers: Record<string, string> = {}): Request {
  return new Request(URL, {
    method: "POST",
    headers: { "content-type": NDJSON, ...headers },
    ...(body === undefined ? {} : { body }),
  });
}

async function runStdio(text: string): Promise<StreamEvent[]> {
  const output = new MemoryWritable();
  const transport = new StdioTransport({
    input: Readable.from([text]),
    output,
    diagnostics: new MemoryWritable(),
  });
  const assembler = new Assembler();

  await transport.read(async (value, line) => {
    for (const result of (await assembler.accept(value, { position: line })).results) {
      await transport.write(result);
    }
  });

  for (const result of assembler.finish().results) {
    await transport.write(result);
  }

  return decode(output.text());
}

async function runHttp(text: string): Promise<StreamEvent[]> {
  const assembler = new Assembler();
  const response = handleStreamRequest(request(text), {
    async onEvent(value, line, session) {
      for (const result of (await assembler.accept(value, { position: line })).results) {
        await session.write(result);
      }
    },
    async onEnd(session) {
      for (const result of assembler.finish().results) {
        await session.write(result);
      }
    },
  });

  expect(response.status).toBe(200);
  return decode(await response.text());
}

async function errorBody(response: Response): Promise<{ code: string; message: string }> {
  expect(response.headers.get("content-type")).toStartWith("application/json");
  return (await response.json()) as { code: string; message: string };
}

describe("http transport request contract", () => {
  test("rejects an unknown path with JSON 404", async () => {
    const response = handleStreamRequest(
      new Request("http://localhost/v1/other", {
        method: "POST",
        headers: { "content-type": NDJSON },
        body: "",
      }),
      { onEvent: () => undefined },
    );

    expect(response.status).toBe(404);
    expect((await errorBody(response)).code).toBe("not_found");
  });

  test("rejects a non-POST method with 405 and Allow", async () => {
    const response = handleStreamRequest(new Request(URL), { onEvent: () => undefined });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect((await errorBody(response)).code).toBe("method_not_allowed");
  });

  test("rejects a non-NDJSON content type with 415", async () => {
    const response = handleStreamRequest(
      request("", { "content-type": "application/json" }),
      { onEvent: () => undefined },
    );

    expect(response.status).toBe(415);
    expect((await errorBody(response)).code).toBe("unsupported_media_type");
  });

  test("rejects duplex mode before reading the body", async () => {
    let handled = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(encode(fixture())));
        controller.close();
      },
    });
    const response = handleStreamRequest(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": NDJSON, "x-decli-stream-mode": "duplex" },
        body,
        duplex: "half",
      } as RequestInit),
      { onEvent: () => void (handled += 1) },
    );

    expect(response.status).toBe(400);
    expect((await errorBody(response)).code).toBe("mode_unsupported");
    expect(handled).toBe(0);
  });

  test("rejects a request without a body with 400", async () => {
    const response = handleStreamRequest(request(), { onEvent: () => undefined });

    expect(response.status).toBe(400);
    expect((await errorBody(response)).code).toBe("invalid_request");
  });

  test("answers with streaming NDJSON headers", () => {
    const response = handleStreamRequest(request(""), { onEvent: () => undefined });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(`${NDJSON}; charset=utf-8`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.body).not.toBeNull();
  });

  test("defaults to one-way mode", async () => {
    const response = handleStreamRequest(request(""), { onEvent: () => undefined });

    expect(response.status).toBe(200);
    await response.text();
  });
});

describe("http transport streaming", () => {
  test("starts the response before the request body ends", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(`${encode(fixture().slice(0, 1))}\n`));
        await gate;

        try {
          controller.enqueue(encoder.encode(`${encode(fixture().slice(1, 2))}\n`));
          controller.close();
        } catch {
          // клиент уже отменил поток
        }
      },
    });
    const response = handleStreamRequest(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": NDJSON },
        body,
        duplex: "half",
      } as RequestInit),
      {
        async onEvent(value, line, session) {
          const event = value as StreamEvent;
          await session.write({
            seq: line,
            type: "stream.ready",
            id: `ready-${line}`,
            payload: { echo: event.type },
          });
        },
      },
    );
    const reader = response.body!.getReader();
    const first = await reader.read();

    expect(first.done).toBe(false);
    expect(decode(new TextDecoder().decode(first.value))[0]?.type).toBe("stream.ready");

    release();
    while (!(await reader.read()).done) {
      // дочитываем остаток
    }
  });

  test("reports a malformed line as an NDJSON stream.error", async () => {
    const results: StreamEvent[] = [];
    const write = (
      session: HttpStreamSession,
      event: StreamEvent,
    ): Promise<void> => session.write(event);

    const response = handleStreamRequest(
      request(`${JSON.stringify(fixture()[0])}\nnot-json\n`),
      {
        onEvent: () => undefined,
        onError: (error, session) => {
          const failure = error as { code?: string; line?: number };
          return write(session, {
            seq: 1,
            type: "stream.error",
            id: "error-1",
            payload: {
              code: failure.code ?? "invalid_event",
              message: String(error),
              ...(failure.line === undefined ? {} : { details: { line: failure.line } }),
            },
          });
        },
        onEnd: (session) =>
          write(session, {
            seq: 2,
            type: "stream.summary",
            id: "summary-2",
            payload: {
              streamId: "stream-1",
              commands: [],
              revisions: [],
              pending: [],
            },
          }),
      },
    );

    expect(response.headers.get("content-type")).toBe(`${NDJSON}; charset=utf-8`);

    const lines = decode(await response.text());
    expect(lines.map((line) => line.type)).toEqual(["stream.error", "stream.summary"]);
    expect(lines[0]?.payload).toMatchObject({
      code: "codec_malformed_line",
      details: { line: 2 },
    });
  });

  test("stops applying events after the client disconnects", async () => {
    const seen: StreamEvent[] = [];
    const events = fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(`${encode(events.slice(0, 2))}\n`));
        await gate;

        try {
          controller.enqueue(encoder.encode(`${encode(events.slice(2, 3))}\n`));
          controller.close();
        } catch {
          // поток уже отменён разрывом
        }
      },
    });
    const abort = new AbortController();
    const response = handleStreamRequest(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": NDJSON },
        body,
        signal: abort.signal,
        duplex: "half",
      } as RequestInit),
      {
        onEvent(value, _line, session) {
          seen.push(value as StreamEvent);

          if (seen.length === 2) {
            abort.abort();
            release();
          }

          return session.write({ seq: 1, type: "stream.warning", id: "w-1", payload: {} });
        },
      },
    );

    await response.text();

    expect(seen.map((event) => event.type)).toEqual(["stream.hello", "cli.create"]);
  });
});

describe("http transport server", () => {
  test("serves one stream over a loopback server on port 0", async () => {
    const assembler = new Assembler();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        handleStreamRequest(request, {
          async onEvent(value, line, session) {
            for (const result of (await assembler.accept(value, { position: line })).results) {
              await session.write(result);
            }
          },
          async onEnd(session) {
            for (const result of assembler.finish().results) {
              await session.write(result);
            }
          },
        }),
    });

    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/v1/streams`, {
        method: "POST",
        headers: { "content-type": NDJSON },
        body: encode(fixture()),
      });

      expect(response.status).toBe(200);
      const events = decode(await response.text());

      expect(events.map((event) => event.type)).toEqual([
        "stream.ready",
        "command.committed",
        "stream.summary",
      ]);
      expect(events.at(-1)?.payload).toMatchObject({
        commands: [{ commandId: "status", revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) }],
        pending: [],
      });
    } finally {
      await server.stop(true);
    }
  });
});

describe("transport parity", () => {
  test("the same fixture over stdio and HTTP yields the same events", async () => {
    const text = `${encode(fixture())}\n`;
    const stdio = await runStdio(text);
    const http = await runHttp(text);

    expect(http).toEqual(stdio);

    const committed = http.filter((event) => event.type === "command.committed");
    expect(committed).toEqual([
      {
        seq: 2,
        type: "command.committed",
        id: "command.committed-2",
        replyTo: "commit-1",
        payload: { commandId: "status", name: "status", revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
      },
    ]);

    const summary = http.at(-1);
    expect(summary?.type).toBe("stream.summary");

    const payload = summary?.payload as SummaryPayload;
    expect(payload.commands).toEqual([
      { commandId: "status", name: "status", revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
    ]);
    expect(payload.revisions).toEqual([
      { commandId: "status", revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
    ]);
    expect(payload.pending).toEqual([]);
  });

  test("a rejected stream ends the same way on both transports", async () => {
    const broken = fixture().map((event) =>
      event.type === "script.seal" ? { ...event, type: "script.forbidden" } : event,
    );
    const text = encode(broken);

    const stdio = await runStdio(text);
    const http = await runHttp(text);

    expect(http).toEqual(stdio);
    expect(http.at(-1)?.type).toBe("stream.summary");
    expect(http.some((event) => event.type === "stream.error")).toBe(true);
  });
});
