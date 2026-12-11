import { describe, expect, test } from "bun:test";
import {
  CodecError,
  CodecNotAnnouncedError,
  type CodecName,
} from "../../packages/codecs/src";
import {
  StreamSession,
  announcesCodec,
  codecCapability,
  isCodecCapability,
  negotiateCapabilities,
} from "../../packages/protocol/src";
import { assertCodecAnnounced } from "../../packages/transports/src";

const hello = (capabilities: readonly string[]) => ({
  seq: 1,
  type: "stream.hello",
  id: "hello-1",
  payload: {
    streamId: "stream-1",
    protocolVersion: "1.0.0",
    capabilities,
  },
});

describe("codec capabilities", () => {
  test("accepts codec.cbor and codec.yaml while ignoring unknown capabilities", () => {
    expect(
      negotiateCapabilities([
        "codec.cbor",
        "codec.yaml",
        "codec.avro",
        "command.*",
        "telemetry.*",
      ]),
    ).toEqual(["codec.cbor", "codec.yaml", "command.*"]);
  });

  test("records codec capabilities in the session and drops unknown ones", () => {
    const session = new StreamSession();
    const result = session.accept(hello(["codec.cbor", "telemetry.*"]));

    expect(result.status).toBe("hello");
    expect(session.capabilities).toEqual(["codec.cbor"]);
    expect(session.hello?.payload.capabilities).toEqual([
      "codec.cbor",
      "telemetry.*",
    ]);

    const unknown = session.accept({
      seq: 2,
      type: "codec.cbor",
      id: "codec-1",
    });

    expect(unknown.status).toBe("rejected");
    expect(unknown.status === "rejected" ? unknown.error.code : "").toBe(
      "unknown_event_type",
    );
  });

  test("exposes stable capability names and exact announcement checks", () => {
    expect(codecCapability("cbor")).toBe("codec.cbor");
    expect(codecCapability("yaml")).toBe("codec.yaml");
    expect(isCodecCapability("codec.cbor")).toBe(true);
    expect(isCodecCapability("codec.yaml")).toBe(true);
    expect(isCodecCapability("codec.avro")).toBe(false);
    expect(announcesCodec(["codec.cbor"], "cbor")).toBe(true);
    expect(announcesCodec(["codec.cbor"], "yaml")).toBe(false);
  });

  test("rejects an unannounced codec before any event reaches the assembler", () => {
    for (const codec of ["cbor", "yaml"] as const) {
      expect(() => assertCodecAnnounced(hello([]), codec)).toThrow(
        CodecNotAnnouncedError,
      );

      const error = (() => {
        try {
          assertCodecAnnounced(hello([]), codec);
        } catch (caught) {
          return caught;
        }
      })();

      expect(error).toBeInstanceOf(CodecError);
      expect((error as CodecNotAnnouncedError).code).toBe("codec_not_announced");
      expect((error as CodecNotAnnouncedError).codec).toBe(codec);
    }
  });

  test("accepts strict JSONL without any announcement", () => {
    expect(() => assertCodecAnnounced(hello([]), "jsonl" as CodecName)).not.toThrow();
    expect(() => assertCodecAnnounced(hello(["codec.cbor"]), "cbor")).not.toThrow();
  });
});
