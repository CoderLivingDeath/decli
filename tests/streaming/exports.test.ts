import { describe, expect, test } from "bun:test";
import {
  Assembler,
  CommandRegistry,
  RevisionStore,
  runProgram,
  type StreamEvent,
} from "decli";
import { PROTOCOL_VERSION, StreamSession, readStreamEvent } from "decli/protocol";
import { JsonlDecoder, encodeJsonl } from "decli/codecs";
import {
  HTTP_STREAM_PATH,
  StdioTransport,
  handleStreamRequest,
} from "decli/transports";

describe("публичные entry points", () => {
  test("корневой пакет реэкспортирует protocol, streaming и codecs", () => {
    expect(typeof runProgram).toBe("function");
    expect(typeof Assembler).toBe("function");
    expect(typeof CommandRegistry).toBe("function");
    expect(typeof RevisionStore).toBe("function");
  });

  test("subpath-и резолвятся по отдельности", () => {
    expect(typeof PROTOCOL_VERSION).toBe("string");
    expect(typeof StreamSession).toBe("function");
    expect(typeof JsonlDecoder).toBe("function");
    expect(typeof encodeJsonl).toBe("function");
    expect(typeof StdioTransport).toBe("function");
    expect(typeof handleStreamRequest).toBe("function");
    expect(HTTP_STREAM_PATH).toBe("/v1/streams");
  });

  test("конверт и JSONL работают через публичные entry points", async () => {
    const event: StreamEvent = { seq: 1, type: "stream.hello", id: "hello" };
    expect(readStreamEvent(event)).toEqual(event);

    const decoded: unknown[] = [];
    const decoder = new JsonlDecoder({
      onEvent: (value) => {
        decoded.push(value);
      },
    });

    await decoder.push(encodeJsonl(event));
    await decoder.end();

    expect(decoded).toEqual([event]);
  });
});
