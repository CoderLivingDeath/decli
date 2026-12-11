import { describe, expect, test } from "bun:test";
import {
  CborDecodeError,
  CborDecoder,
  CborEncodeError,
  MAX_CBOR_ITEM_BYTES,
  encodeCbor,
} from "../../packages/codecs/src";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  assemble,
  decodeCbor,
  encodeCborStream,
  streamEvents,
} from "./helpers";

async function decodeError(
  bytes: Uint8Array,
  chunkSize = 4096,
): Promise<CborDecodeError> {
  try {
    await decodeCbor(bytes, chunkSize);
  } catch (error) {
    if (error instanceof CborDecodeError) {
      return error;
    }

    throw error;
  }

  throw new Error("decoder accepted the bytes");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let offset = 0;

  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }

  return result;
}

describe("CBOR round trip", () => {
  test("round trips the shared event fixture one item per event", async () => {
    const events = streamEvents();
    const bytes = encodeCborStream(events);

    expect(bytes[0]! >> 5).toBe(5);

    const decoded = await decodeCbor(bytes, 1);

    expect(decoded).toEqual(events);
    expect(decoded).toHaveLength(events.length);
  });

  test("is byte-stable and keeps a fractional payload value", async () => {
    const event: StreamEvent = {
      seq: 2,
      type: "stream.warning",
      id: "warning-1",
      payload: { ratio: 3.5, nested: [true, null, { text: "ok" }] },
    };

    const first = encodeCbor(event);
    const second = encodeCbor(event);

    expect(first).toEqual(second);
    expect((await decodeCbor(first, 2))[0]).toEqual(event);
  });

  test("rejects non-finite numbers while encoding", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        encodeCbor({
          seq: 1,
          type: "cli.create",
          id: "cli-1",
          payload: { value },
        }),
      ).toThrow(CborEncodeError);
    }
  });

  test("decodes a known definite-length map", async () => {
    const bytes = Uint8Array.from([
      0xa2,
      0x63, 0x73, 0x65, 0x71, 0x01,
      0x64, 0x74, 0x79, 0x70, 0x65, 0x61, 0x78,
    ]);

    expect(await decodeCbor(bytes, 1)).toEqual([{ seq: 1, type: "x" }]);
  });
});

describe("CBOR rejected items", () => {
  test("rejects tags, byte strings, indefinite items, unsafe integers and non-string keys", async () => {
    const cases = [
      Uint8Array.from([0xc1, 0x1a, 0x65, 0x00, 0x00, 0x00]),
      Uint8Array.from([0x41, 0x00]),
      Uint8Array.from([0x9f, 0x01, 0xff]),
      Uint8Array.from([
        0x1b, 0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
      ]),
      Uint8Array.from([0xa1, 0x01, 0x02]),
      Uint8Array.from([
        0xfb, 0x7f, 0xf0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      ]),
      Uint8Array.from([0xa2, 0x61, 0x61, 0x01, 0x61, 0x61, 0x02]),
    ];

    for (const bytes of cases) {
      const error = await decodeError(bytes);

      expect(error.code).toBe("codec_unsupported_item");
      expect(error.item).toBe(1);
      expect(error.offset).toBe(0);
    }
  });

  test("reports a truncated item at the byte where decoding stopped", async () => {
    const first = encodeCbor({
      seq: 1,
      type: "stream.hello",
      id: "hello-1",
      payload: { streamId: "s", protocolVersion: "1.0.0", capabilities: [] },
    });
    const second = encodeCbor({ seq: 2, type: "cli.create", id: "cli-1" });
    const bytes = concat(first, second.subarray(0, second.length - 2));

    let error: unknown;

    try {
      await decodeCbor(bytes, 4096);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CborDecodeError);
    expect(error).toMatchObject({
      code: "codec_truncated_item",
      item: 2,
      offset: first.length,
    });
    expect((error as CborDecodeError).stoppedAt).toBe(bytes.length);
  });

  test("applies no item after a rejected item", async () => {
    const first = encodeCbor({
      seq: 1,
      type: "cli.create",
      id: "cli-1",
      payload: { name: "demo" },
    });
    const third = encodeCbor({
      seq: 3,
      type: "cli.create",
      id: "cli-3",
      payload: { name: "late" },
    });
    const seen: unknown[] = [];
    const decoder = new CborDecoder({
      onEvent: (value) => {
        seen.push(value);
      },
    });
    const tag = Uint8Array.from([0xc1, 0x00]);
    const bytes = concat(first, tag, third);

    let error: unknown;

    try {
      await decoder.push(bytes);
      await decoder.end();
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CborDecodeError);
    expect((error as CborDecodeError).code).toBe("codec_unsupported_item");
    expect(seen).toEqual([
      { seq: 1, type: "cli.create", id: "cli-1", payload: { name: "demo" } },
    ]);

    await expect(decoder.end()).rejects.toBe(error);
  });

  test("rejects an item over 1 MiB", async () => {
    const oversized = encodeCbor({
      seq: 1,
      type: "cli.create",
      id: "cli-1",
      payload: { text: "x".repeat(MAX_CBOR_ITEM_BYTES) },
    });
    const error = await decodeError(oversized);

    expect(error.code).toBe("codec_item_too_long");

    const declared = Uint8Array.from([
      0x9b, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x01,
    ]);
    const declaredError = await decodeError(declared);

    expect(declaredError.code).toBe("codec_item_too_long");
  });
});

describe("CBOR empty input", () => {
  test("yields no events and leaves the missing handshake to the assembler", async () => {
    expect(await decodeCbor(new Uint8Array(0))).toEqual([]);

    const outcome = await assemble([
      { seq: 1, type: "cli.create", id: "late", payload: { name: "demo" } },
    ]);

    expect(outcome).toEqual({ code: "handshake_missing", applied: 0 });
  });
});
