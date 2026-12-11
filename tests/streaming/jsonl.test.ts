import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  JsonlDecodeError,
  JsonlDecoder,
  encodeJsonl,
  type JsonlEventHandler,
} from "../../packages/codecs/src";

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

async function decodeAll(
  text: string,
  chunkSize = 3,
): Promise<Array<{ value: unknown; line: number }>> {
  const events: Array<{ value: unknown; line: number }> = [];

  await decodeInChunks(text, chunkSize, (value, line) => {
    events.push({ value, line });
  });

  return events;
}

describe("JSONL round trip", () => {
  test("preserves every envelope field and the payload", async () => {
    const decoded = await decodeAll(fixture("round-trip.jsonl"));

    expect(decoded.map((event) => event.line)).toEqual([1, 3, 4, 5]);

    const values = decoded.map((event) => event.value) as StreamEvent[];

    expect(values[0]).toEqual({
      seq: 1,
      type: "stream.hello",
      id: "hello-1",
      payload: {
        streamId: "stream-1",
        protocolVersion: "1.0.0",
        capabilities: ["execution.*", "command.commit"],
      },
    });
    expect(values[1]?.payload).toEqual({
      commandId: "status",
      spec: { name: "status", description: "Показать статус" },
    });
    expect(values[2]?.replyTo).toBe("command-1");
    expect(values[3]?.revision).toBe("sha256:abc123");
    expect(values[3]?.payload).toEqual({
      commandId: "status",
      digest: "sha256:abc123",
    });

    for (const value of values) {
      const encoded = encodeJsonl(value);
      expect(encoded.endsWith("\n")).toBe(true);
      expect((await decodeAll(encoded)).map((event) => event.value)).toEqual([value]);
    }
  });

  test("ignores blank lines but keeps physical line numbers", async () => {
    const text = [
      '{"seq":1,"type":"cli.create","id":"a","payload":{}}',
      "",
      "   ",
      '{"seq":2,"type":"command.commit","id":"b","payload":{}}',
      "",
    ].join("\n");

    const decoded = await decodeAll(text, 1);

    expect(decoded.map((event) => event.line)).toEqual([1, 4]);
  });

  test("accepts CRLF line endings", async () => {
    const decoded = await decodeAll(
      '{"seq":1,"type":"cli.create","id":"a"}\r\n\r\n{"seq":2,"type":"command.commit","id":"b"}\r\n',
      1,
    );

    expect(decoded.map((event) => event.line)).toEqual([1, 3]);
  });

  test("keeps a large payload intact across small chunks", async () => {
    const chunk = "x".repeat(2 * 1024 * 1024);
    const event: StreamEvent = {
      seq: 7,
      type: "script.append",
      id: "big-1",
      payload: { commandId: "status", scriptId: "s1", chunk },
    };

    const encoded = encodeJsonl(event);
    const decoded = await decodeAll(encoded, 64 * 1024);

    expect(decoded).toHaveLength(1);
    expect(decoded[0]?.value).toEqual(event);
  });

  test("does not split a multi-byte character across chunks", async () => {
    const event: StreamEvent = {
      seq: 2,
      type: "stream.warning",
      id: "warning-1",
      payload: { code: "event_duplicate", message: "Дубликат 🚫" },
    };

    const decoded = await decodeAll(encodeJsonl(event), 1);

    expect(decoded.map((item) => item.value)).toEqual([event]);
  });
});

describe("JSONL errors", () => {
  test("reports the line number and applies no later events", async () => {
    const seen: number[] = [];
    const decoder = new JsonlDecoder({
      onEvent: (_value, line) => {
        seen.push(line);
      },
    });

    const bytes = new TextEncoder().encode(fixture("malformed-line.jsonl"));
    let error: unknown;

    try {
      for (let offset = 0; offset < bytes.length; offset += 5) {
        await decoder.push(bytes.subarray(offset, offset + 5));
      }
      await decoder.end();
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(JsonlDecodeError);
    expect(error).toMatchObject({ code: "codec_malformed_line", line: 3 });
    expect(seen).toEqual([1, 2]);

    await expect(decoder.push('{"seq":5,"type":"cli.create","id":"late"}\n')).rejects.toBe(
      error,
    );
    expect(seen).toEqual([1, 2]);
  });

  test("stays terminal after an event handler throws", async () => {
    const decoder = new JsonlDecoder({
      onEvent: () => {
        throw new Error("stream rejected");
      },
    });
    const input = [
      '{"seq":1,"type":"cli.create","id":"a"}',
      '{"seq":2,"type":"cli.create","id":"b"}',
      "",
    ].join("\n");

    await expect(decoder.push(input)).rejects.toThrow("stream rejected");
    await expect(decoder.push('{"seq":3,"type":"cli.create","id":"c"}\n')).rejects.toThrow(
      "stream rejected",
    );
  });
});
