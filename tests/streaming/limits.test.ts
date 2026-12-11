import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  JsonlDecodeError,
  JsonlDecoder,
  MAX_JSONL_LINE_BYTES,
  type JsonlEventHandler,
} from "../../packages/codecs/src";
import { Assembler, MAX_SCRIPT_CHUNK_BYTES } from "../../packages/streaming/src";
import { runStreamSession } from "../../packages/transports/src";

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

function fixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../fixtures/streaming/${name}`, import.meta.url)),
    "utf8",
  );
}

async function decodeInChunks(
  text: string,
  chunkSize: number,
  onEvent: JsonlEventHandler,
): Promise<void> {
  const decoder = new JsonlDecoder({ onEvent });
  const bytes = new TextEncoder().encode(text);

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    await decoder.push(bytes.subarray(offset, offset + chunkSize));
  }

  await decoder.end();
}

function decode(text: string): StreamEvent[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);
}

function hello(): StreamEvent {
  return {
    seq: 1,
    type: "stream.hello",
    id: "hello-1",
    payload: {
      streamId: "stream-limits",
      protocolVersion: "1.0.0",
      capabilities: [],
    },
  };
}

async function runPiped(text: string): Promise<{
  code: number;
  events: StreamEvent[];
  diagnostics: string;
}> {
  const input = new PassThrough();
  const output = new MemoryWritable();
  const diagnostics = new MemoryWritable();
  const session = runStreamSession({ input, output, diagnostics });

  input.end(text);

  return {
    code: await session,
    events: decode(output.text()),
    diagnostics: diagnostics.text(),
  };
}

describe("JSONL line limit", () => {
  test("rejects line-too-long.jsonl with line_too_long and no later events", async () => {
    const seen: number[] = [];
    const decoder = new JsonlDecoder({
      onEvent: (_value, line) => {
        seen.push(line);
      },
    });
    const bytes = new TextEncoder().encode(fixture("line-too-long.jsonl"));
    let error: unknown;

    try {
      for (let offset = 0; offset < bytes.length; offset += 64 * 1024) {
        await decoder.push(bytes.subarray(offset, offset + 64 * 1024));
      }
      await decoder.end();
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(JsonlDecodeError);
    expect(error).toMatchObject({ code: "line_too_long", line: 3 });
    expect(seen).toEqual([1, 2]);

    await expect(decoder.push('{"seq":4,"type":"cli.create","id":"late"}\n')).rejects.toBe(
      error,
    );
    expect(seen).toEqual([1, 2]);
  });

  test("fails an oversized line before its newline and keeps no partial buffer", async () => {
    const decoder = new JsonlDecoder({
      onEvent: () => {
        throw new Error("must not receive an event");
      },
    });
    const oversized = new Uint8Array(MAX_JSONL_LINE_BYTES + 1).fill(0x20);

    const error = decoder.push(oversized);
    await expect(error).rejects.toMatchObject({
      code: "line_too_long",
      line: 1,
    });

    // После отказа декодер терминален и не накапливает остаток строки.
    await expect(decoder.push("\n")).rejects.toMatchObject({
      code: "line_too_long",
      line: 1,
    });
  });

  test("accepts a line at the limit", async () => {
    const prefix = '{"seq":1,"type":"cli.create","id":"a"}';
    const padding = " ".repeat(MAX_JSONL_LINE_BYTES - prefix.length);
    const events: unknown[] = [];

    await decodeInChunks(`${prefix}${padding}`, 64 * 1024, (value) => {
      events.push(value);
    });

    expect(events).toEqual([{ seq: 1, type: "cli.create", id: "a" }]);
  });
});

describe("script.append chunk limit", () => {
  test("rejects an oversized chunk and keeps only earlier chunks", async () => {
    const assembler = new Assembler();
    const events: StreamEvent[] = [
      hello(),
      {
        seq: 2,
        type: "cli.create",
        id: "cli-1",
        payload: { name: "demo" },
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
        id: "append-ok",
        payload: { commandId: "status", scriptId: "main", chunk: "initial" },
      },
      {
        seq: 6,
        type: "script.append",
        id: "append-long",
        payload: {
          commandId: "status",
          scriptId: "main",
          chunk: "x".repeat(MAX_SCRIPT_CHUNK_BYTES + 1),
        },
      },
    ];

    for (const [index, event] of events.entries()) {
      await assembler.accept(event, { position: index + 1 });
    }

    expect(assembler.error?.code).toBe("chunk_too_long");
    expect(assembler.exitCode).toBe(2);
    expect(assembler.commands[0]?.scripts.get("main")?.chunks).toEqual(["initial"]);
    expect(assembler.registry.list()).toEqual([]);

    const finish = assembler.finish();
    expect(finish.results.at(-1)?.type).toBe("stream.summary");
    expect(finish.results.at(-1)).toBe(finish.summary);
  });
});

describe("runStreamSession", () => {
  test("a valid piped stream exits 0 with ready first and summary last", async () => {
    const { code, events, diagnostics } = await runPiped(fixture("two-commands.jsonl"));

    expect(code).toBe(0);
    expect(events[0]).toMatchObject({ seq: 1, type: "stream.ready" });
    expect(events.at(-1)?.type).toBe("stream.summary");
    expect(events.some((event) => event.type === "stream.error")).toBe(false);
    expect(diagnostics).toBe("");

    const summary = events.at(-1)?.payload as {
      commands: Array<{ commandId: string }>;
    };
    expect(summary.commands.map((command) => command.commandId)).toEqual([
      "first",
      "second",
    ]);
  });

  test("a malformed piped stream exits 2 with codec_malformed_line", async () => {
    const { code, events, diagnostics } = await runPiped(fixture("malformed-line.jsonl"));

    expect(code).toBe(2);
    expect(events[0]).toMatchObject({ seq: 1, type: "stream.ready" });
    expect(events.at(-1)?.type).toBe("stream.summary");

    const error = events.find((event) => event.type === "stream.error");
    expect(error?.payload).toMatchObject({
      code: "codec_malformed_line",
      details: { line: 3 },
    });
    expect(diagnostics).toContain("codec_malformed_line");
  });

  test("an oversized piped line exits 2 with line_too_long", async () => {
    const { code, events, diagnostics } = await runPiped(fixture("line-too-long.jsonl"));

    expect(code).toBe(2);
    expect(events[0]).toMatchObject({ seq: 1, type: "stream.ready" });
    expect(events.at(-1)?.type).toBe("stream.summary");

    const error = events.find((event) => event.type === "stream.error");
    expect(error?.payload).toMatchObject({
      code: "line_too_long",
      details: { line: 3 },
    });
    expect(diagnostics).toContain("line_too_long");
  });
});
