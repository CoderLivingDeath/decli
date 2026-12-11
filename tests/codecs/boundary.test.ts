import { describe, expect, test } from "bun:test";
import {
  CodecSelectionError,
  DEFAULT_CODEC,
  createCodec,
  decodeStream,
  encodeEvent,
  encodeJsonl,
  isCodecName,
  type CodecName,
} from "../../packages/codecs/src";
import type { StreamEvent } from "../../packages/protocol/src";
import { readCodecBytes, streamEvents } from "./helpers";

const hello = streamEvents()[0]!;

async function decodeAll(
  codec: CodecName,
  bytes: Uint8Array,
  chunkSize = 5,
): Promise<unknown[]> {
  const events: unknown[] = [];

  for await (const event of decodeStream(
    (async function* () {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        yield bytes.subarray(offset, offset + chunkSize);
      }
    })(),
    { codec },
  )) {
    events.push(event.value);
  }

  return events;
}

describe("shared codec boundary", () => {
  test("defaults to JSONL and keeps the existing JSONL bytes", () => {
    expect(DEFAULT_CODEC).toBe("jsonl");
    expect(isCodecName("jsonl")).toBe(true);
    expect(isCodecName("cbor")).toBe(true);
    expect(isCodecName("yaml")).toBe(true);
    expect(isCodecName("xml")).toBe(false);

    const expected = new TextEncoder().encode(encodeJsonl(hello));

    expect(encodeEvent(hello)).toEqual(expected);
    expect(encodeEvent(hello, { codec: "jsonl" })).toEqual(expected);
    expect(createCodec().encode(hello)).toEqual(expected);
  });

  test("one encode/decode boundary carries all three codecs", async () => {
    const events = streamEvents();

    for (const codec of ["jsonl", "cbor", "yaml"] as const) {
      const encoded = events.map((event) => encodeEvent(event, { codec }));
      const bytes = new Uint8Array(
        encoded.reduce((total, part) => total + part.length, 0),
      );
      let offset = 0;

      for (const part of encoded) {
        bytes.set(part, offset);
        offset += part.length;
      }

      expect(await decodeAll(codec, bytes)).toEqual(events);
      expect(await decodeAll(codec, bytes)).toHaveLength(events.length);
    }
  });

  test("keeps JSONL decode positions as 1-based lines", async () => {
    for await (const event of decodeStream(
      (async function* () {
        yield new TextEncoder().encode("\n\n");
      })(),
      { codec: "jsonl" },
    )) {
      throw new Error(`unexpected event ${String(event.value)}`);
    }

    const positions: number[] = [];

    for await (const event of decodeStream(
      (async function* () {
        yield new TextEncoder().encode("\n" + JSON.stringify(hello) + "\n");
      })(),
      { codec: "jsonl" },
    )) {
      positions.push(event.position);
    }

    expect(positions).toEqual([2]);
  });

  test("returns a shared error type for malformed fixtures", async () => {
    await expect(decodeAll("cbor", readCodecBytes("malformed-tag.cbor"))).rejects.toMatchObject({
      code: "codec_unsupported_item",
      item: 1,
    });

    await expect(
      decodeAll("yaml", readCodecBytes("malformed-duplicate-key.yaml")),
    ).rejects.toMatchObject({
      code: "codec_duplicate_key",
      document: 1,
    });
  });

  test("rejects an unknown codec through the shared error", () => {
    expect(() => encodeEvent(hello, { codec: "xml" as CodecName })).toThrow(
      CodecSelectionError,
    );
  });
});
