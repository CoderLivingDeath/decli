import type { StreamEvent } from "@decli/protocol";
import { CodecError } from "./errors";

/** Код ошибки кодека, переносимый в `stream.error`. */
export type CborErrorCode =
  | "codec_malformed_item"
  | "codec_truncated_item"
  | "codec_unsupported_item"
  | "codec_item_too_long";

/** Предел одного CBOR-элемента в байтах. */
export const MAX_CBOR_ITEM_BYTES = 1024 * 1024;

/**
 * Глубина вложенности ограничена, чтобы элемент из вложенных массивов
 * не исчерпал стек рекурсивного разбора.
 */
const MAX_CBOR_DEPTH = 256;

/** Ошибка разбора CBOR: 1-based индекс элемента и 0-based смещение начала. */
export class CborDecodeError extends CodecError {
  readonly code: CborErrorCode;
  readonly item: number;
  readonly offset: number;
  /** Для `codec_truncated_item` — смещение, на котором закончились байты. */
  readonly stoppedAt: number | undefined;

  constructor(
    message: string,
    code: CborErrorCode,
    item: number,
    offset: number,
    stoppedAt?: number,
  ) {
    super(`item ${item} at byte ${offset}: ${message}`);
    this.name = "CborDecodeError";
    this.code = code;
    this.item = item;
    this.offset = offset;
    this.stoppedAt = stoppedAt;
  }
}

/** Ошибка кодирования значения вне принятой JSON-модели данных. */
export class CborEncodeError extends CodecError {
  readonly code = "codec_unsupported_item" as const;

  constructor(message: string) {
    super(message);
    this.name = "CborEncodeError";
  }
}

export type CborEventHandler = (
  value: unknown,
  item: number,
) => void | Promise<void>;

export interface CborDecoderOptions {
  /** Получает разобранный элемент; конверт проверяет `@decli/protocol`. */
  readonly onEvent: CborEventHandler;
}

class ByteWriter {
  #bytes = new Uint8Array(64);
  #length = 0;

  push(...values: number[]): void {
    this.#ensure(values.length);

    for (const value of values) {
      this.#bytes[this.#length] = value;
      this.#length += 1;
    }
  }

  pushBytes(bytes: Uint8Array): void {
    this.#ensure(bytes.length);
    this.#bytes.set(bytes, this.#length);
    this.#length += bytes.length;
  }

  toUint8Array(): Uint8Array {
    return this.#bytes.slice(0, this.#length);
  }

  #ensure(extra: number): void {
    const required = this.#length + extra;

    if (required <= this.#bytes.length) {
      return;
    }

    let size = this.#bytes.length * 2;

    while (size < required) {
      size *= 2;
    }

    const next = new Uint8Array(size);
    next.set(this.#bytes.subarray(0, this.#length));
    this.#bytes = next;
  }
}

function writeHead(major: number, value: number, out: ByteWriter): void {
  if (value < 24) {
    out.push((major << 5) | value);
    return;
  }

  if (value <= 0xff) {
    out.push((major << 5) | 24, value);
    return;
  }

  if (value <= 0xffff) {
    out.push((major << 5) | 25, value >> 8, value & 0xff);
    return;
  }

  if (value <= 0xffffffff) {
    out.push(
      (major << 5) | 26,
      (value >>> 24) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    );
    return;
  }

  out.push((major << 5) | 27);
  writeUint64(value, out);
}

function writeUint64(value: number, out: ByteWriter): void {
  let remaining = value;

  for (let shift = 7; shift >= 0; shift -= 1) {
    const divisor = 2 ** (shift * 8);
    const byte = Math.floor(remaining / divisor) & 0xff;
    out.push(byte);
    remaining -= byte * divisor;
  }
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function writeValue(value: unknown, out: ByteWriter, depth: number): void {
  if (depth > MAX_CBOR_DEPTH) {
    throw new CborEncodeError("value is nested too deeply");
  }

  if (value === null) {
    out.push(0xf6);
    return;
  }

  switch (typeof value) {
    case "boolean":
      out.push(value ? 0xf5 : 0xf4);
      return;
    case "number": {
      if (!Number.isFinite(value)) {
        throw new CborEncodeError("non-finite numbers are not supported");
      }

      if (Number.isInteger(value)) {
        if (!Number.isSafeInteger(value)) {
          throw new CborEncodeError(
            "integer is outside the safe JSON range",
          );
        }

        if (value >= 0) {
          writeHead(0, value, out);
        } else {
          writeHead(1, -1 - value, out);
        }
        return;
      }

      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, value, false);
      out.push(0xfb);
      out.pushBytes(new Uint8Array(view.buffer));
      return;
    }
    case "string": {
      const bytes = new TextEncoder().encode(value);
      writeHead(3, bytes.length, out);
      out.pushBytes(bytes);
      return;
    }
    case "object": {
      if (Array.isArray(value)) {
        writeHead(4, value.length, out);

        for (const item of value) {
          writeValue(item, out, depth + 1);
        }
        return;
      }

      if (!isPlainObject(value)) {
        throw new CborEncodeError(
          "only arrays, plain objects, strings, numbers, booleans and null are supported",
        );
      }

      const keys = Object.keys(value);
      writeHead(5, keys.length, out);

      for (const key of keys) {
        writeValue(key, out, depth + 1);
        writeValue(value[key], out, depth + 1);
      }
      return;
    }
    default:
      throw new CborEncodeError(
        `unsupported CBOR value of type ${typeof value}`,
      );
  }
}

/** Кодирует событие одним элементом определённой длины. */
export function encodeCbor(event: StreamEvent): Uint8Array {
  const out = new ByteWriter();
  writeValue(event, out, 0);
  return out.toUint8Array();
}

const INCOMPLETE: unique symbol = Symbol("cbor-incomplete");

class CborProblem extends Error {
  readonly code: CborErrorCode;

  constructor(code: CborErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

class Reader {
  readonly bytes: Uint8Array;
  position = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  readByte(): number {
    if (this.position >= this.bytes.length) {
      throw INCOMPLETE;
    }

    const byte = this.bytes[this.position]!;

    this.position += 1;

    return byte;
  }

  readBytes(length: number): Uint8Array {
    if (this.position + length > this.bytes.length) {
      throw INCOMPLETE;
    }

    const bytes = this.bytes.subarray(this.position, this.position + length);
    this.position += length;
    return bytes;
  }
}

function readUint(reader: Reader, size: number): number {
  let value = 0;

  for (let index = 0; index < size; index += 1) {
    value = value * 256 + reader.readByte();

    if (value > Number.MAX_SAFE_INTEGER) {
      throw new CborProblem(
        "codec_unsupported_item",
        "integer is outside the safe JSON range",
      );
    }
  }

  return value;
}

function readArgument(reader: Reader, info: number): number {
  if (info < 24) {
    return info;
  }

  switch (info) {
    case 24:
      return reader.readByte();
    case 25:
      return readUint(reader, 2);
    case 26:
      return readUint(reader, 4);
    case 27:
      return readUint(reader, 8);
    case 31:
      throw new CborProblem(
        "codec_unsupported_item",
        "indefinite-length items are not supported",
      );
    default:
      throw new CborProblem(
        "codec_malformed_item",
        `reserved additional information ${info}`,
      );
  }
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });

function readText(reader: Reader, length: number): string {
  const bytes = reader.readBytes(length);

  try {
    return UTF8.decode(bytes);
  } catch {
    throw new CborProblem("codec_malformed_item", "invalid UTF-8 text string");
  }
}

function readFloat16(reader: Reader): number {
  const high = reader.readByte();
  const low = reader.readByte();
  const bits = (high << 8) | low;
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;

  if (exponent === 0) {
    return sign * 2 ** -14 * (fraction / 1024);
  }

  if (exponent === 31) {
    return fraction === 0 ? sign * Infinity : Number.NaN;
  }

  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function readFloat(reader: Reader, size: 2 | 4 | 8): number {
  if (size === 2) {
    return readFloat16(reader);
  }

  const bytes = reader.readBytes(size);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  return size === 4 ? view.getFloat32(0, false) : view.getFloat64(0, false);
}

function finite(value: number): number {
  if (!Number.isFinite(value)) {
    throw new CborProblem(
      "codec_unsupported_item",
      "non-finite numbers are not supported",
    );
  }

  return value;
}

function decodeSimple(reader: Reader, info: number): unknown {
  switch (info) {
    case 20:
      return false;
    case 21:
      return true;
    case 22:
      return null;
    case 23:
      throw new CborProblem(
        "codec_unsupported_item",
        "CBOR undefined is not part of the JSON data model",
      );
    case 25:
      return finite(readFloat(reader, 2));
    case 26:
      return finite(readFloat(reader, 4));
    case 27:
      return finite(readFloat(reader, 8));
    case 31:
      throw new CborProblem("codec_malformed_item", "unexpected break");
    default:
      throw new CborProblem(
        "codec_unsupported_item",
        `simple value ${info} is not supported`,
      );
  }
}

function decodeValue(reader: Reader, depth: number): unknown {
  if (depth > MAX_CBOR_DEPTH) {
    throw new CborProblem("codec_unsupported_item", "item is nested too deeply");
  }

  const initial = reader.readByte();
  const major = initial >> 5;
  const info = initial & 0x1f;

  if (major === 7) {
    return decodeSimple(reader, info);
  }

  const argument = readArgument(reader, info);

  switch (major) {
    case 0:
      return argument;
    case 1: {
      const value = -1 - argument;

      if (!Number.isSafeInteger(value)) {
        throw new CborProblem(
          "codec_unsupported_item",
          "integer is outside the safe JSON range",
        );
      }

      return value;
    }
    case 2:
      throw new CborProblem(
        "codec_unsupported_item",
        "byte strings are not part of the JSON data model",
      );
    case 3:
      if (argument > MAX_CBOR_ITEM_BYTES) {
        throw new CborProblem(
          "codec_item_too_long",
          `item exceeds ${MAX_CBOR_ITEM_BYTES} bytes`,
        );
      }

      return readText(reader, argument);
    case 4: {
      if (argument > MAX_CBOR_ITEM_BYTES) {
        throw new CborProblem(
          "codec_item_too_long",
          `item exceeds ${MAX_CBOR_ITEM_BYTES} bytes`,
        );
      }

      const items: unknown[] = [];

      for (let index = 0; index < argument; index += 1) {
        items.push(decodeValue(reader, depth + 1));
      }

      return items;
    }
    case 5: {
      if (argument > MAX_CBOR_ITEM_BYTES) {
        throw new CborProblem(
          "codec_item_too_long",
          `item exceeds ${MAX_CBOR_ITEM_BYTES} bytes`,
        );
      }

      const map: Record<string, unknown> = {};

      for (let index = 0; index < argument; index += 1) {
        const key = decodeValue(reader, depth + 1);

        if (typeof key !== "string") {
          throw new CborProblem(
            "codec_unsupported_item",
            "map keys must be text strings",
          );
        }

        if (Object.prototype.hasOwnProperty.call(map, key)) {
          throw new CborProblem(
            "codec_unsupported_item",
            `duplicate map key ${JSON.stringify(key)}`,
          );
        }

        const mapValue = decodeValue(reader, depth + 1);
        Object.defineProperty(map, key, {
          value: mapValue,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }

      return map;
    }
    case 6:
      throw new CborProblem(
        "codec_unsupported_item",
        "tags are not supported",
      );
    default:
      throw new CborProblem("codec_malformed_item", `unknown major type ${major}`);
  }
}

/**
 * Инкрементальный декодер CBOR-последовательности: элементы выдаются по мере
 * готовности, без внешнего массива или префикса длины.
 * После ошибки декодер терминален: следующие элементы не применяются.
 */
export class CborDecoder {
  readonly #onEvent: CborEventHandler;
  #buffer = new Uint8Array(0);
  #length = 0;
  #offset = 0;
  #item = 0;
  #failed = false;
  #failure: unknown;

  constructor(options: CborDecoderOptions) {
    this.#onEvent = options.onEvent;
  }

  /** Индекс последнего разобранного элемента. */
  get item(): number {
    return this.#item;
  }

  /** Смещение начала следующего элемента. */
  get offset(): number {
    return this.#offset;
  }

  async push(chunk: Uint8Array): Promise<void> {
    this.#assertAlive();

    if (chunk.length === 0) {
      return;
    }

    this.#append(chunk);
    await this.#drain();
  }

  async end(): Promise<void> {
    this.#assertAlive();

    if (this.#length === 0) {
      return;
    }

    throw this.#fail(
      "codec_truncated_item",
      `stream ended at byte ${this.#offset + this.#length}`,
      this.#item + 1,
      this.#offset,
      this.#offset + this.#length,
    );
  }

  #append(chunk: Uint8Array): void {
    const required = this.#length + chunk.length;

    if (required > this.#buffer.length) {
      let size = Math.max(64, this.#buffer.length * 2);

      while (size < required) {
        size *= 2;
      }

      const next = new Uint8Array(size);
      next.set(this.#buffer.subarray(0, this.#length));
      this.#buffer = next;
    }

    this.#buffer.set(chunk, this.#length);
    this.#length = required;
  }

  async #drain(): Promise<void> {
    while (this.#length > 0) {
      const item = this.#item + 1;
      let value: unknown;
      let end: number;

      try {
        const reader = new Reader(this.#buffer.subarray(0, this.#length));
        value = decodeValue(reader, 0);
        end = reader.position;
      } catch (error) {
        if (error === INCOMPLETE) {
          if (this.#length > MAX_CBOR_ITEM_BYTES) {
            throw this.#fail(
              "codec_item_too_long",
              `item exceeds ${MAX_CBOR_ITEM_BYTES} bytes`,
              item,
              this.#offset,
            );
          }

          return;
        }

        if (error instanceof CborProblem) {
          throw this.#fail(error.code, error.message, item, this.#offset);
        }

        throw this.#fail(
          "codec_malformed_item",
          error instanceof Error ? error.message : String(error),
          item,
          this.#offset,
        );
      }

      if (end > MAX_CBOR_ITEM_BYTES) {
        throw this.#fail(
          "codec_item_too_long",
          `item exceeds ${MAX_CBOR_ITEM_BYTES} bytes`,
          item,
          this.#offset,
        );
      }

      const remaining = this.#length - end;

      if (remaining > 0) {
        this.#buffer.copyWithin(0, end, this.#length);
      }

      this.#length = remaining;
      this.#item = item;
      this.#offset += end;

      try {
        await this.#onEvent(value, item);
      } catch (error) {
        this.#failed = true;
        this.#failure = error;
        throw error;
      }
    }
  }

  #fail(
    code: CborErrorCode,
    message: string,
    item: number,
    offset: number,
    stoppedAt?: number,
  ): CborDecodeError {
    const error = new CborDecodeError(message, code, item, offset, stoppedAt);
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
