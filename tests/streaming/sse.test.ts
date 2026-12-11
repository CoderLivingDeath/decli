import { describe, expect, test } from "bun:test";
import type { StreamEvent } from "../../packages/protocol/src";
import { Assembler, type SummaryPayload } from "../../packages/streaming/src";
import {
  SSE_MEDIA_TYPE,
  handleStreamRequest,
  type HttpStreamSession,
} from "../../packages/transports/src";
import {
  NDJSON,
  encode,
  fixture,
  handlers,
  parseSse,
  runHttp,
  runStdio,
} from "./transport-helpers";

const STREAM_URL = "http://localhost/v1/streams";
const SSE = "text/event-stream";

function request(
  body?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(STREAM_URL, {
    method: "POST",
    headers: { "content-type": NDJSON, ...headers },
    ...(body === undefined ? {} : { body }),
  });
}

function summaryEvent(overrides: Partial<StreamEvent> = {}): StreamEvent {
  return {
    seq: 1,
    type: "stream.summary",
    id: "summary-1",
    payload: { streamId: "stream-1", commands: [], revisions: [], pending: [] },
    ...overrides,
  };
}

describe("sse response framing", () => {
  test("answers with one event: decli record per result and closes after summary", async () => {
    const response = handleStreamRequest(request("", { accept: SSE }), {
      onEvent: () => undefined,
      async onEnd(session) {
        await session.write(summaryEvent());
        // После summary ответ уже закрыт: эта запись не должна попасть в тело.
        await session.write(summaryEvent({ seq: 2, type: "stream.warning", id: "warning-2" }));
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(`${SSE_MEDIA_TYPE}; charset=utf-8`);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const text = await response.text();
    const records = parseSse(text);

    expect(records).toHaveLength(1);
    expect(records[0]?.event).toBe("decli");
    expect(records[0]?.data).not.toContain("\n");
    expect(records[0]?.id).toBeUndefined();
    expect(records[0]?.retry).toBeUndefined();
    expect(JSON.parse(records[0]?.data ?? "")).toMatchObject({ type: "stream.summary" });
    expect(text.endsWith("\n\n")).toBe(true);
  });

  test("rejects an accept that allows neither SSE nor NDJSON", async () => {
    let handled = 0;
    const response = handleStreamRequest(
      request("", { accept: "application/json" }),
      { onEvent: () => void (handled += 1) },
    );

    expect(response.status).toBe(406);
    expect(await response.json()).toMatchObject({ code: "not_acceptable" });
    expect(handled).toBe(0);
  });

  test("keeps NDJSON for a wildcard accept", async () => {
    const response = handleStreamRequest(request("", { accept: "*/*" }), {
      onEvent: () => undefined,
    });

    expect(response.headers.get("content-type")).toBe(`${NDJSON}; charset=utf-8`);
    await response.text();
  });
});

describe("sse session lifecycle", () => {
  test("carries the same events as stdio and HTTP NDJSON", async () => {
    const events = fixture();
    const stdio = await runStdio(events);
    const http = await runHttp(events);
    const sse = await runHttp(events, SSE);

    expect(sse.response.status).toBe(200);
    expect(sse.events).toEqual(stdio.events);
    expect(sse.events).toEqual(http.events);
    expect(sse.events[0]?.type).toBe("stream.ready");
    expect(sse.events.at(-1)?.type).toBe("stream.summary");

    const payload = sse.events.at(-1)?.payload as SummaryPayload;
    expect(payload.commands).toEqual([
      {
        commandId: "status",
        name: "status",
        revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      },
    ]);
    expect(payload.revisions).toEqual([
      { commandId: "status", revision: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
    ]);
    expect(payload.pending).toEqual([]);
  });

  test("reports a malformed event as stream.error followed by summary", async () => {
    const assembler = new Assembler();
    const response = handleStreamRequest(
      request(`${JSON.stringify(fixture()[0])}\nnot-json\n`, { accept: SSE }),
      handlers(assembler),
    );

    const events = parseSse(await response.text()).map(
      (record) => JSON.parse(record.data ?? "") as StreamEvent,
    );

    expect(events.map((event) => event.type)).toEqual([
      "stream.ready",
      "stream.error",
      "stream.summary",
    ]);
    expect(events[1]?.payload).toMatchObject({
      code: "codec_malformed_line",
      details: { line: 2 },
    });
    expect(assembler.exitCode).toBe(2);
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
      new Request(STREAM_URL, {
        method: "POST",
        headers: { "content-type": NDJSON, accept: SSE },
        body,
        signal: abort.signal,
        duplex: "half",
      } as RequestInit),
      {
        onEvent(value, _line, session: HttpStreamSession) {
          seen.push(value as StreamEvent);

          if (seen.length === 2) {
            abort.abort();
            release();
          }

          return session.write(
            summaryEvent({ seq: seen.length, type: "stream.warning", id: `warning-${seen.length}` }),
          );
        },
      },
    );

    await response.text();

    expect(seen.map((event) => event.type)).toEqual(["stream.hello", "cli.create"]);
  });
});
