import { readFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  Assembler,
  AssemblyError,
  type AssemblyErrorCode,
} from "../../packages/streaming/src";
import {
  StdioTransport,
  handleStreamRequest,
  type HttpStreamOptions,
} from "../../packages/transports/src";

export const NDJSON = "application/x-ndjson";

export class MemoryWritable extends Writable {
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

let fixtureEvents: StreamEvent[] | undefined;

export function fixture(): StreamEvent[] {
  fixtureEvents ??= readFileSync(
    fileURLToPath(new URL("../fixtures/streaming/status-command.jsonl", import.meta.url)),
    "utf8",
  )
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);

  return fixtureEvents;
}

export function encode(events: readonly StreamEvent[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

export function decode(text: string): StreamEvent[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);
}

/** Один SSE-блок: поля записи до пустой строки. */
export interface SseRecord {
  event?: string;
  data?: string;
  id?: string;
  retry?: string;
}

export function parseSse(text: string): SseRecord[] {
  return text
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => {
      const record: SseRecord = {};

      for (const line of block.split("\n")) {
        if (line === "" || line.startsWith(":")) {
          continue;
        }

        const separator = line.indexOf(":");
        const field = separator < 0 ? line : line.slice(0, separator);
        const raw = separator < 0 ? "" : line.slice(separator + 1);
        const value = raw.startsWith(" ") ? raw.slice(1) : raw;

        if (field === "event" || field === "data" || field === "id" || field === "retry") {
          record[field] = value;
        }
      }

      return record;
    });
}

export function sseEvents(text: string): StreamEvent[] {
  return parseSse(text).map((record) => JSON.parse(record.data ?? "") as StreamEvent);
}

/** Единый набор колбэков: сборка и кодечные ошибки одинаковы на всех транспортах. */
export function handlers(assembler: Assembler): HttpStreamOptions {
  return {
    async onEvent(value, line, session) {
      for (const result of (await assembler.accept(value, { position: line })).results) {
        await session.write(result);
      }
    },
    async onError(error, session) {
      const failure = error as { code?: string; line?: number; frame?: number };
      const details = {
        ...(failure.line === undefined ? {} : { line: failure.line }),
        ...(failure.frame === undefined ? {} : { position: failure.frame }),
      };

      for (const result of assembler.fail(
        new AssemblyError(
          (failure.code ?? "invalid_event") as AssemblyErrorCode,
          String(error),
          details,
        ),
      )) {
        await session.write(result);
      }
    },
    async onEnd(session) {
      for (const result of assembler.finish().results) {
        await session.write(result);
      }
    },
  };
}

export async function runStdio(events: readonly StreamEvent[]): Promise<{
  assembler: Assembler;
  events: StreamEvent[];
}> {
  const assembler = new Assembler();
  const output = new MemoryWritable();
  const transport = new StdioTransport({
    input: Readable.from([`${encode(events)}\n`]),
    output,
    diagnostics: new MemoryWritable(),
  });

  await transport.read(async (value, line) => {
    for (const result of (await assembler.accept(value, { position: line })).results) {
      await transport.write(result);
    }
  });

  for (const result of assembler.finish().results) {
    await transport.write(result);
  }

  return { assembler, events: decode(output.text()) };
}

/** HTTP NDJSON или SSE через настоящий loopback-сервер на порту 0. */
export async function runHttp(
  events: readonly StreamEvent[],
  accept?: string,
): Promise<{ assembler: Assembler; events: StreamEvent[]; response: Response }> {
  const assembler = new Assembler();
  const handlersForSession = handlers(assembler);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => handleStreamRequest(request, handlersForSession),
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/v1/streams`, {
      method: "POST",
      headers: {
        "content-type": NDJSON,
        ...(accept === undefined ? {} : { accept }),
      },
      body: encode(events),
    });
    const text = await response.text();

    return {
      assembler,
      events: accept === "text/event-stream" ? sseEvents(text) : decode(text),
      response,
    };
  } finally {
    await server.stop(true);
  }
}
