import {
  Document,
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseAllDocuments,
} from "yaml";
import type { StreamEvent } from "@decli/protocol";
import { CodecError } from "./errors";

/** Код ошибки кодека, переносимый в `stream.error`. */
export type YamlErrorCode =
  | "codec_malformed_document"
  | "codec_unsupported_construct"
  | "codec_duplicate_key"
  | "codec_document_too_long";

/** Предел одного YAML-документа в байтах. */
export const MAX_YAML_DOCUMENT_BYTES = 1024 * 1024;

/** Ошибка разбора YAML: 1-based индекс документа. */
export class YamlDecodeError extends CodecError {
  readonly code: YamlErrorCode;
  readonly document: number;

  constructor(message: string, code: YamlErrorCode, document: number) {
    super(`document ${document}: ${message}`);
    this.name = "YamlDecodeError";
    this.code = code;
    this.document = document;
  }
}

/** Ошибка кодирования значения вне принятой JSON-модели данных. */
export class YamlEncodeError extends CodecError {
  readonly code = "codec_unsupported_construct" as const;

  constructor(message: string) {
    super(message);
    this.name = "YamlEncodeError";
  }
}

export type YamlEventHandler = (
  value: unknown,
  document: number,
) => void | Promise<void>;

export interface YamlDecoderOptions {
  /** Получает разобранный документ; конверт проверяет `@decli/protocol`. */
  readonly onEvent: YamlEventHandler;
}

const PARSE_OPTIONS = {
  schema: "core",
  uniqueKeys: true,
  merge: false,
} as const;

const STRINGIFY_OPTIONS = {
  lineWidth: 0,
} as const;

const MAX_DEPTH = 256;

const JSON_NUMBER =
  /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}(?:(?:[Tt]|[ \t]+)\d{1,2}:\d{2}:\d{2}(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d{1,2}(?::?\d{2})?))?)?$/;

const ALLOWED_TAGS = new Set([
  "tag:yaml.org,2002:str",
  "tag:yaml.org,2002:int",
  "tag:yaml.org,2002:float",
  "tag:yaml.org,2002:bool",
  "tag:yaml.org,2002:null",
  "tag:yaml.org,2002:seq",
  "tag:yaml.org,2002:map",
]);

class YamlProblem extends Error {
  readonly code: YamlErrorCode;

  constructor(code: YamlErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function unsupported(message: string): never {
  throw new YamlProblem("codec_unsupported_construct", message);
}

function assertSafeNode(node: unknown, depth = 0): void {
  if (depth > MAX_DEPTH) {
    unsupported("document is nested too deeply");
  }

  if (isAlias(node)) {
    unsupported("aliases are not supported");
  }

  if (
    (isScalar(node) || isMap(node) || isSeq(node)) &&
    node.anchor !== undefined
  ) {
    unsupported("anchors are not supported");
  }

  if (isNode(node) && node.tag !== undefined && !ALLOWED_TAGS.has(node.tag)) {
    unsupported(`tag ${node.tag} is not supported`);
  }

  if (isScalar(node)) {
    if (typeof node.value === "number") {
      if (!Number.isFinite(node.value)) {
        unsupported("non-finite numbers are not supported");
      }

      if (Number.isInteger(node.value) && !Number.isSafeInteger(node.value)) {
        unsupported("integer is outside the safe JSON range");
      }

      if (node.type === "PLAIN" && !JSON_NUMBER.test(node.source ?? "")) {
        unsupported(`number ${JSON.stringify(node.source)} is not a JSON number`);
      }
    }

    if (
      node.type === "PLAIN" &&
      typeof node.value === "string" &&
      TIMESTAMP.test(node.source ?? node.value)
    ) {
      unsupported("timestamps must be quoted to stay strings");
    }

    return;
  }

  if (isMap(node)) {
    for (const pair of node.items) {
      const key = pair.key;

      if (isScalar(key) && key.value === "<<") {
        unsupported("merge keys are not supported");
      }

      if (!isScalar(key) || typeof key.value !== "string") {
        unsupported("mapping keys must be strings");
      }

      assertSafeNode(key, depth + 1);
      assertSafeNode(pair.value, depth + 1);
    }

    return;
  }

  if (isSeq(node)) {
    for (const item of node.items) {
      assertSafeNode(item, depth + 1);
    }
  }
}

function assertJsonValue(value: unknown, depth = 0): void {
  if (depth > MAX_DEPTH) {
    throw new YamlEncodeError("value is nested too deeply");
  }

  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new YamlEncodeError("non-finite numbers are not supported");
    }

    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new YamlEncodeError("integer is outside the safe JSON range");
    }

    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      assertJsonValue(item, depth + 1);
    }

    return;
  }

  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      throw new YamlEncodeError("only plain objects are supported");
    }

    for (const key of Object.keys(value)) {
      assertJsonValue((value as Record<string, unknown>)[key], depth + 1);
    }

    return;
  }

  throw new YamlEncodeError(`unsupported YAML value of type ${typeof value}`);
}

/** Строковое значение в форме даты пришлось бы разбирать как unsafe timestamp. */
function quoteTimestampStrings(node: unknown): void {
  if (isScalar(node)) {
    if (typeof node.value === "string" && TIMESTAMP.test(node.value)) {
      node.type = "QUOTE_DOUBLE";
    }

    return;
  }

  if (isMap(node)) {
    for (const pair of node.items) {
      quoteTimestampStrings(pair.key);
      quoteTimestampStrings(pair.value);
    }

    return;
  }

  if (isSeq(node)) {
    for (const item of node.items) {
      quoteTimestampStrings(item);
    }
  }
}

/** Кодирует событие одним YAML-документом с разделителем `---`. */
export function encodeYaml(event: StreamEvent): Uint8Array {
  assertJsonValue(event);
  const document = new Document(event, { schema: "core" });
  quoteTimestampStrings(document.contents);
  return new TextEncoder().encode(
    `---\n${document.toString(STRINGIFY_OPTIONS)}`,
  );
}

function toJsonValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) {
    unsupported("document is nested too deeply");
  }

  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      unsupported("non-finite numbers are not supported");
    }

    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      unsupported("integer is outside the safe JSON range");
    }

    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item, depth + 1));
  }

  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      unsupported("document constructs a non-plain object");
    }

    const result: Record<string, unknown> = {};

    for (const key of Object.keys(value)) {
      Object.defineProperty(result, key, {
        value: toJsonValue(
          (value as Record<string, unknown>)[key],
          depth + 1,
        ),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    return result;
  }

  throw new YamlProblem(
    "codec_unsupported_construct",
    `unsupported value of type ${typeof value}`,
  );
}

function isBlankText(text: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }

    if (trimmed === "---" || trimmed === "...") {
      continue;
    }

    if (
      (trimmed.startsWith("--- ") || trimmed.startsWith("... ")) &&
      trimmed.slice(4).trimStart().startsWith("#")
    ) {
      continue;
    }

    return false;
  }

  return true;
}

function markerIndex(text: string, from: number, atEnd: boolean): number {
  let index = from;

  while (index < text.length) {
    const newline = text.indexOf("\n", index);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(index, lineEnd).replace(/\r$/, "");

    if (line.startsWith("---") || line.startsWith("...")) {
      const rest = line.slice(3);
      const isMarker =
        rest === "" || rest.startsWith(" ") || rest.startsWith("\t");

      if (isMarker) {
        if (newline < 0 && !atEnd) {
          return -1;
        }

        return index;
      }
    }

    if (newline < 0) {
      return -1;
    }

    index = newline + 1;
  }

  return -1;
}

function markerEnd(text: string, index: number): number {
  const newline = text.indexOf("\n", index);
  return newline < 0 ? text.length : newline + 1;
}

function parseErrorCode(code: string | undefined): YamlErrorCode {
  if (code === "DUPLICATE_KEY") {
    return "codec_duplicate_key";
  }

  if (code === "TAG_RESOLVE_FAILED" || code === "ALIAS_PROPS") {
    return "codec_unsupported_construct";
  }

  return "codec_malformed_document";
}

/**
 * Инкрементальный декодер YAML-потока: один непустой документ — одно событие,
 * пустые документы пропускаются без сдвига последовательности.
 * После ошибки декодер терминален: следующие документы не применяются.
 */
export class YamlDecoder {
  readonly #onEvent: YamlEventHandler;
  readonly #text = new TextDecoder("utf-8", { fatal: true });
  #pending = "";
  #document = 0;
  #ended = false;
  #failed = false;
  #failure: unknown;

  constructor(options: YamlDecoderOptions) {
    this.#onEvent = options.onEvent;
  }

  /** Индекс последнего разобранного документа. */
  get document(): number {
    return this.#document;
  }

  async push(chunk: string | Uint8Array): Promise<void> {
    this.#assertAlive();

    const bytes =
      typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;

    try {
      this.#pending += this.#text.decode(bytes, { stream: true });
    } catch {
      throw this.#fail(
        "codec_malformed_document",
        "invalid UTF-8",
        this.#document + 1,
      );
    }

    await this.#drain(false);
  }

  async end(): Promise<void> {
    this.#assertAlive();

    if (this.#ended) {
      return;
    }

    this.#ended = true;

    try {
      this.#pending += this.#text.decode();
    } catch {
      throw this.#fail(
        "codec_malformed_document",
        "invalid UTF-8",
        this.#document + 1,
      );
    }

    await this.#drain(true);
  }

  async #drain(atEnd: boolean): Promise<void> {
    while (this.#pending.length > 0) {
      const first = markerIndex(this.#pending, 0, atEnd);

      if (first === 0 && this.#pending.startsWith("...")) {
        this.#pending = this.#pending.slice(markerEnd(this.#pending, 0));
        continue;
      }

      const bodyStart = first === 0 ? markerEnd(this.#pending, 0) : 0;
      const next = markerIndex(this.#pending, bodyStart, atEnd);

      if (next < 0 && !atEnd) {
        return;
      }

      const end = next < 0 ? this.#pending.length : next;
      const segment = this.#pending.slice(0, end);

      if (next < 0) {
        this.#pending = "";
      } else if (this.#pending.startsWith("...", next)) {
        this.#pending = this.#pending.slice(markerEnd(this.#pending, next));
      } else {
        this.#pending = this.#pending.slice(next);
      }

      await this.#emit(segment);

      if (this.#pending.length === 0) {
        return;
      }
    }
  }

  async #emit(segment: string): Promise<void> {
    if (isBlankText(segment)) {
      return;
    }

    if (Buffer.byteLength(segment, "utf8") > MAX_YAML_DOCUMENT_BYTES) {
      throw this.#fail(
        "codec_document_too_long",
        `document exceeds ${MAX_YAML_DOCUMENT_BYTES} bytes`,
        this.#document + 1,
      );
    }

    let documents;

    try {
      documents = parseAllDocuments(segment, PARSE_OPTIONS);
    } catch (error) {
      throw this.#fail(
        "codec_malformed_document",
        error instanceof Error ? error.message : String(error),
        this.#document + 1,
      );
    }

    for (const document of documents) {
      this.#document += 1;
      const index = this.#document;
      const range = document.range;
      const source = range === undefined ? segment : segment.slice(range[0], range[2]);

      if (isBlankText(source)) {
        continue;
      }

      const problem = document.errors[0];

      if (problem !== undefined) {
        throw this.#fail(parseErrorCode(problem.code), problem.message, index);
      }

      const warning = document.warnings.find(
        (item) => item.code === "TAG_RESOLVE_FAILED",
      );

      if (warning !== undefined) {
        throw this.#fail(
          "codec_unsupported_construct",
          warning.message,
          index,
        );
      }

      if (!isMap(document.contents)) {
        throw this.#fail(
          "codec_malformed_document",
          "document must be a mapping",
          index,
        );
      }

      try {
        assertSafeNode(document.contents);
      } catch (error) {
        if (error instanceof YamlProblem) {
          throw this.#fail(error.code, error.message, index);
        }

        throw error;
      }

      let value: unknown;

      try {
        value = toJsonValue(document.toJS());
      } catch (error) {
        if (error instanceof YamlProblem) {
          throw this.#fail(error.code, error.message, index);
        }

        throw this.#fail(
          "codec_malformed_document",
          error instanceof Error ? error.message : String(error),
          index,
        );
      }

      try {
        await this.#onEvent(value, index);
      } catch (error) {
        this.#failed = true;
        this.#failure = error;
        throw error;
      }
    }
  }

  #fail(
    code: YamlErrorCode,
    message: string,
    document: number,
  ): YamlDecodeError {
    const error = new YamlDecodeError(message, code, document);
    this.#failed = true;
    this.#failure = error;
    return error;
  }

  #assertAlive(): void {
    if (this.#failed) {
      throw this.#failure;
    }
  }
}
