import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CborDecoder,
  JsonlDecoder,
  YamlDecoder,
  encodeCbor,
  encodeJsonl,
  encodeYaml,
} from "../../packages/codecs/src";
import type { StreamEvent } from "../../packages/protocol/src";
import { Assembler } from "../../packages/streaming/src";

export function readCodecFixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../fixtures/codecs/${name}`, import.meta.url)),
    "utf8",
  );
}

export function readCodecBytes(name: string): Uint8Array {
  return new Uint8Array(
    readFileSync(
      fileURLToPath(new URL(`../fixtures/codecs/${name}`, import.meta.url)),
    ),
  );
}

export function streamEvents(): StreamEvent[] {
  return JSON.parse(readCodecFixture("stream-events.json")) as StreamEvent[];
}

export async function decodeCbor(
  bytes: Uint8Array,
  chunkSize = 5,
): Promise<unknown[]> {
  const events: unknown[] = [];
  const decoder = new CborDecoder({
    onEvent: (value) => {
      events.push(value);
    },
  });

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    await decoder.push(bytes.subarray(offset, offset + chunkSize));
  }

  await decoder.end();
  return events;
}

export async function decodeYaml(
  bytes: Uint8Array,
  chunkSize = 5,
): Promise<unknown[]> {
  const events: unknown[] = [];
  const decoder = new YamlDecoder({
    onEvent: (value) => {
      events.push(value);
    },
  });

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    await decoder.push(bytes.subarray(offset, offset + chunkSize));
  }

  await decoder.end();
  return events;
}

export async function decodeJsonl(
  text: string,
  chunkSize = 5,
): Promise<unknown[]> {
  const events: unknown[] = [];
  const decoder = new JsonlDecoder({
    onEvent: (value) => {
      events.push(value);
    },
  });
  const bytes = new TextEncoder().encode(text);

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    await decoder.push(bytes.subarray(offset, offset + chunkSize));
  }

  await decoder.end();
  return events;
}

export function encodeJsonlStream(events: readonly StreamEvent[]): Uint8Array {
  return new TextEncoder().encode(
    events.map((event) => encodeJsonl(event)).join(""),
  );
}

export function encodeCborStream(events: readonly StreamEvent[]): Uint8Array {
  const parts = events.map((event) => encodeCbor(event));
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

export function encodeYamlStream(events: readonly StreamEvent[]): Uint8Array {
  return new TextEncoder().encode(
    events
      .map((event) => new TextDecoder().decode(encodeYaml(event)))
      .join(""),
  );
}

export interface AssemblyOutcome {
  readonly code: string | undefined;
  readonly applied: number;
}

export async function assemble(events: readonly unknown[]): Promise<AssemblyOutcome> {
  const assembler = new Assembler();
  let applied = 0;

  for (const event of events) {
    const acceptance = await assembler.accept(event);

    if (acceptance.status === "rejected") {
      break;
    }

    applied += 1;
  }

  assembler.finish();

  return { code: assembler.error?.code, applied };
}
