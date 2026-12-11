import { describe, expect, test } from "bun:test";
import {
  MAX_YAML_DOCUMENT_BYTES,
  YamlDecodeError,
  YamlDecoder,
} from "../../packages/codecs/src";
import {
  assemble,
  decodeYaml,
  encodeYamlStream,
  streamEvents,
} from "./helpers";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

async function decodeError(text: string): Promise<{ error: YamlDecodeError; seen: unknown[] }> {
  const seen: unknown[] = [];
  const decoder = new YamlDecoder({
    onEvent: (value) => {
      seen.push(value);
    },
  });

  try {
    await decoder.push(bytes(text));
    await decoder.end();
  } catch (error) {
    if (error instanceof YamlDecodeError) {
      return { error, seen };
    }

    throw error;
  }

  throw new Error("decoder accepted the input");
}

describe("YAML round trip", () => {
  test("writes one document per event with exactly one separator each", async () => {
    const events = streamEvents().slice(0, 3);
    const encoded = encodeYamlStream(events);
    const text = new TextDecoder().decode(encoded);

    expect(text.match(/^---$/gm)).toHaveLength(3);
    expect(text).not.toContain("...");
    expect(await decodeYaml(encoded, 1)).toEqual(events);
  });

  test("round trips the shared event fixture with nested arrays and nulls", async () => {
    const events = streamEvents();
    const encoded = encodeYamlStream(events);

    expect(await decodeYaml(encoded, 7)).toEqual(events);
  });

  test("accepts a document end marker without producing an event", async () => {
    const decoded = await decodeYaml(
      bytes("---\na: 1\n...\n---\nb: 2\n"),
      1,
    );

    expect(decoded).toEqual([{ a: 1 }, { b: 2 }]);
  });

  test("ignores empty documents without shifting the stream", async () => {
    const decoded = await decodeYaml(
      bytes("---\na: 1\n---\n---\nb: 2\n"),
      1,
    );

    expect(decoded).toEqual([{ a: 1 }, { b: 2 }]);
  });

  test("quotes timestamp-like strings so its own output stays safe", async () => {
    const event = {
      seq: 1,
      type: "stream.warning",
      id: "warning-1",
      payload: { date: "2026-12-11", map: { "2026-12-11": "x" } },
    };

    expect(await decodeYaml(encodeYamlStream([event]), 1)).toEqual([event]);
  });

  test("keeps quoted strings and JSON-compatible scalars", async () => {
    const decoded = await decodeYaml(
      bytes(
        '---\nquoted: "2026-12-11"\nnumber: 3.5\nflag: true\nnone: null\n',
      ),
      1,
    );

    expect(decoded).toEqual([
      { quoted: "2026-12-11", number: 3.5, flag: true, none: null },
    ]);
  });
});

describe("YAML safe profile", () => {
  test("rejects custom and object-constructing tags", async () => {
    for (const text of [
      "---\na: !!js/function 'x'\n",
      "---\na: !!binary aGk=\n",
      "---\na: !!set {b, c}\n",
      "---\na: !!omap [{b: 1}]\n",
      "---\na: !custom value\n",
    ]) {
      const { error, seen } = await decodeError(text);

      expect(error.code).toBe("codec_unsupported_construct");
      expect(error.document).toBe(1);
      expect(seen).toEqual([]);
    }
  });

  test("rejects anchors, aliases and merge keys", async () => {
    for (const text of [
      "---\na: &x 1\nb: *x\n",
      "---\nbase: &b {a: 1}\nc: {<<: *b, d: 2}\n",
    ]) {
      const { error } = await decodeError(text);

      expect(error.code).toBe("codec_unsupported_construct");
    }
  });

  test("rejects an unquoted timestamp and non-JSON numbers", async () => {
    for (const text of [
      "---\na: 2026-12-11\n",
      "---\na: 0x10\n",
      "---\na: 01\n",
      "---\na: .inf\n",
      "---\na: .nan\n",
    ]) {
      const { error } = await decodeError(text);

      expect(error.code).toBe("codec_unsupported_construct");
    }
  });

  test("rejects a duplicate mapping key", async () => {
    const { error } = await decodeError("---\na: 1\na: 2\n");

    expect(error.code).toBe("codec_duplicate_key");
    expect(error.document).toBe(1);
  });

  test("rejects a non-mapping document and malformed input", async () => {
    for (const text of ["---\n[1, 2]\n", "---\na: [\n"]) {
      const { error } = await decodeError(text);

      expect(error.code).toBe("codec_malformed_document");
      expect(error.document).toBe(1);
    }
  });

  test("stops at the failing document and applies no later document", async () => {
    const { error, seen } = await decodeError(
      "---\na: 1\n---\nb: !!binary aGk=\n---\nc: 3\n",
    );

    expect(error.code).toBe("codec_unsupported_construct");
    expect(error.document).toBe(2);
    expect(seen).toEqual([{ a: 1 }]);
  });
});

describe("YAML document limit", () => {
  test("rejects a document over 1 MiB", async () => {
    const text = `---\ntext: ${"x".repeat(MAX_YAML_DOCUMENT_BYTES)}\n`;
    const { error } = await decodeError(text);

    expect(error.code).toBe("codec_document_too_long");
    expect(error.document).toBe(1);
  });
});

describe("YAML empty input", () => {
  test("yields no events and leaves the missing handshake to the assembler", async () => {
    expect(await decodeYaml(new Uint8Array(0))).toEqual([]);

    const outcome = await assemble([
      { seq: 1, type: "cli.create", id: "late", payload: { name: "demo" } },
    ]);

    expect(outcome).toEqual({ code: "handshake_missing", applied: 0 });
  });
});
