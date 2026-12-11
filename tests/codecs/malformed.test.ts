import { describe, expect, test } from "bun:test";
import {
  CborDecodeError,
  CborDecoder,
  CodecError,
  YamlDecodeError,
  YamlDecoder,
} from "../../packages/codecs/src";
import { readCodecBytes } from "./helpers";

async function cborOutcome(
  name: string,
): Promise<{ error: CborDecodeError; seen: unknown[] }> {
  const seen: unknown[] = [];
  const decoder = new CborDecoder({
    onEvent: (value) => {
      seen.push(value);
    },
  });

  try {
    await decoder.push(readCodecBytes(name));
    await decoder.end();
  } catch (error) {
    if (error instanceof CborDecodeError) {
      return { error, seen };
    }

    throw error;
  }

  throw new Error(`${name} was accepted`);
}

async function yamlOutcome(
  name: string,
): Promise<{ error: YamlDecodeError; seen: unknown[] }> {
  const seen: unknown[] = [];
  const decoder = new YamlDecoder({
    onEvent: (value) => {
      seen.push(value);
    },
  });

  try {
    await decoder.push(readCodecBytes(name));
    await decoder.end();
  } catch (error) {
    if (error instanceof YamlDecodeError) {
      return { error, seen };
    }

    throw error;
  }

  throw new Error(`${name} was accepted`);
}

describe("malformed CBOR fixtures", () => {
  test("reject indefinite items, tags and byte strings as unsupported", async () => {
    for (const name of [
      "malformed-indefinite.cbor",
      "malformed-tag.cbor",
      "malformed-byte-string.cbor",
    ]) {
      const { error, seen } = await cborOutcome(name);

      expect(error).toBeInstanceOf(CodecError);
      expect(error.code).toBe("codec_unsupported_item");
      expect(error.item).toBe(1);
      expect(error.offset).toBe(0);
      expect(seen).toEqual([]);
    }
  });

  test("reports a truncated fixture with its item and stopped offset", async () => {
    const { error } = await cborOutcome("malformed-truncated.cbor");

    expect(error.code).toBe("codec_truncated_item");
    expect(error.item).toBe(1);
    expect(error.offset).toBe(0);
    expect(error.stoppedAt).toBe(5);
  });

  test("applies the item before the failure and none after it", async () => {
    const { error, seen } = await cborOutcome("malformed-middle-item.cbor");

    expect(error.code).toBe("codec_unsupported_item");
    expect(error.item).toBe(2);
    expect(seen).toEqual([{ seq: 1, type: "x" }]);
  });
});

describe("malformed YAML fixtures", () => {
  test("reject aliases, merge keys, custom tags and timestamps", async () => {
    for (const name of [
      "malformed-alias.yaml",
      "malformed-merge-key.yaml",
      "malformed-tag.yaml",
      "malformed-timestamp.yaml",
    ]) {
      const { error, seen } = await yamlOutcome(name);

      expect(error).toBeInstanceOf(CodecError);
      expect(error.code).toBe("codec_unsupported_construct");
      expect(error.document).toBe(1);
      expect(seen).toEqual([]);
    }
  });

  test("rejects duplicate keys and non-mapping documents", async () => {
    const duplicate = await yamlOutcome("malformed-duplicate-key.yaml");

    expect(duplicate.error.code).toBe("codec_duplicate_key");
    expect(duplicate.error.document).toBe(1);

    const sequence = await yamlOutcome("malformed-non-mapping.yaml");

    expect(sequence.error.code).toBe("codec_malformed_document");
    expect(sequence.error.document).toBe(1);
  });

  test("applies documents before the failure and none after it", async () => {
    const { error, seen } = await yamlOutcome("malformed-middle-document.yaml");

    expect(error.code).toBe("codec_unsupported_construct");
    expect(error.document).toBe(2);
    expect(seen).toEqual([{ a: 1 }]);
  });
});
