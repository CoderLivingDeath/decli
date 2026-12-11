import { describe, expect, test } from "bun:test";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  assemble,
  decodeCbor,
  decodeJsonl,
  decodeYaml,
  encodeCborStream,
  encodeJsonlStream,
  encodeYamlStream,
  streamEvents,
} from "./helpers";

interface Codec {
  readonly name: string;
  readonly encode: (events: readonly StreamEvent[]) => Uint8Array;
  readonly decode: (bytes: Uint8Array) => Promise<unknown[]>;
}

const CODECS: readonly Codec[] = [
  {
    name: "jsonl",
    encode: encodeJsonlStream,
    decode: (bytes) => decodeJsonl(new TextDecoder().decode(bytes), 3),
  },
  { name: "cbor", encode: encodeCborStream, decode: (bytes) => decodeCbor(bytes, 3) },
  { name: "yaml", encode: encodeYamlStream, decode: (bytes) => decodeYaml(bytes, 3) },
];

const hello = streamEvents()[0]!;

describe("codec parity", () => {
  test("JSONL, CBOR and YAML decode to the same event objects", async () => {
    const events = streamEvents();
    const decoded: unknown[][] = [];

    for (const codec of CODECS) {
      const result = await codec.decode(codec.encode(events));

      expect(result).toEqual(events);
      decoded.push(result);
    }

    expect(decoded[1]).toEqual(decoded[0]!);
    expect(decoded[2]).toEqual(decoded[0]!);
  });

  test("sequence gap produces the same assembler outcome", async () => {
    const events: StreamEvent[] = [
      hello,
      { ...streamEvents()[2]!, seq: 3, id: "gap-1" },
    ];
    const outcomes = [];

    for (const codec of CODECS) {
      outcomes.push(await assemble(await codec.decode(codec.encode(events))));
    }

    expect(outcomes).toEqual([
      { code: "sequence_gap", applied: 1 },
      { code: "sequence_gap", applied: 1 },
      { code: "sequence_gap", applied: 1 },
    ]);
  });

  test("duplicate event id produces the same assembler outcome", async () => {
    const events: StreamEvent[] = [
      hello,
      {
        seq: 2,
        type: "cli.create",
        id: "duplicate-1",
        payload: { name: "first" },
      },
      {
        seq: 3,
        type: "cli.create",
        id: "duplicate-1",
        payload: { name: "second" },
      },
    ];
    const outcomes = [];

    for (const codec of CODECS) {
      outcomes.push(await assemble(await codec.decode(codec.encode(events))));
    }

    expect(outcomes).toEqual([
      { code: "event_id_conflict", applied: 2 },
      { code: "event_id_conflict", applied: 2 },
      { code: "event_id_conflict", applied: 2 },
    ]);
  });

  test("unknown event type produces the same assembler outcome", async () => {
    const events: StreamEvent[] = [
      hello,
      { seq: 2, type: "mystery.event", id: "unknown-1", payload: {} },
    ];
    const outcomes = [];

    for (const codec of CODECS) {
      outcomes.push(await assemble(await codec.decode(codec.encode(events))));
    }

    expect(outcomes).toEqual([
      { code: "unknown_event_type", applied: 1 },
      { code: "unknown_event_type", applied: 1 },
      { code: "unknown_event_type", applied: 1 },
    ]);
  });

  test("bad digest produces the same assembler outcome", async () => {
    const events = streamEvents()
      .slice(0, 8)
      .map((event) =>
        event.type === "command.commit"
          ? {
              ...event,
              payload: {
                ...(event.payload as Record<string, unknown>),
                digest: `sha256:${"0".repeat(64)}`,
              },
            }
          : event,
      );
    const outcomes = [];

    for (const codec of CODECS) {
      outcomes.push(await assemble(await codec.decode(codec.encode(events))));
    }

    expect(outcomes).toEqual([
      { code: "revision_digest_mismatch", applied: 7 },
      { code: "revision_digest_mismatch", applied: 7 },
      { code: "revision_digest_mismatch", applied: 7 },
    ]);
  });
});
