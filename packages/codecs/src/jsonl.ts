import type { StreamEvent } from "@decli/protocol";
import { CodecError } from "./errors";

/** Код ошибки кодека, переносимый в `stream.error`. */
export type JsonlErrorCode = "codec_malformed_line" | "line_too_long";

/** Предел строки JSONL в байтах, не считая перевода строки. */
export const MAX_JSONL_LINE_BYTES = 1024 * 1024;

/** Ошибка разбора JSONL-строки; номер строки считается с единицы. */
export class JsonlDecodeError extends CodecError {
  readonly code: JsonlErrorCode;
  readonly line: number;

  constructor(
    message: string,
    line: number,
    code: JsonlErrorCode = "codec_malformed_line",
  ) {
    super(`line ${line}: ${message}`);
    this.name = "JsonlDecodeError";
    this.code = code;
    this.line = line;
  }
}

export type JsonlEventHandler = (
  value: unknown,
  line: number,
) => void | Promise<void>;

export interface JsonlDecoderOptions {
  /** Получает разобранное значение строки; конверт проверяет `@decli/protocol`. */
  readonly onEvent: JsonlEventHandler;
}

const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;

function concat(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.length === 0) {
    return right;
  }

  const result = new Uint8Array(left.length + right.length);
  result.set(left);
  result.set(right, left.length);
  return result;
}

/** Кодирует событие одной строкой UTF-8; поле payload сохраняется целиком. */
export function encodeJsonl(event: StreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/**
 * Инкрементальный декодер JSONL: строки выдаются по мере поступления чанков,
 * пустые строки пропускаются, последняя строка без перевода строки входит в EOF.
 * Строка длиннее 1 MiB отклоняется с `line_too_long` и не буферизуется целиком.
 * После ошибки декодер терминален: следующие строки не применяются.
 */
export class JsonlDecoder {
  readonly #onEvent: JsonlEventHandler;
  readonly #text = new TextDecoder("utf-8", { fatal: true });
  #buffer: Uint8Array = new Uint8Array(0);
  #line = 0;
  #failed = false;
  #failure: unknown;

  constructor(options: JsonlDecoderOptions) {
    this.#onEvent = options.onEvent;
  }

  get line(): number {
    return this.#line;
  }

  async push(chunk: string | Uint8Array): Promise<void> {
    this.#assertAlive();
    const bytes =
      typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    let start = 0;

    for (;;) {
      const end = bytes.indexOf(NEWLINE, start);

      if (end < 0) {
        this.#extend(bytes.subarray(start));
        return;
      }

      this.#extend(bytes.subarray(start, end));
      const line = this.#buffer;
      this.#buffer = new Uint8Array(0);
      this.#line += 1;
      start = end + 1;
      await this.#emit(line);
    }
  }

  async end(): Promise<void> {
    this.#assertAlive();

    if (this.#buffer.length > 0) {
      const trailing = this.#buffer;
      this.#buffer = new Uint8Array(0);
      this.#line += 1;
      await this.#emit(trailing);
    }
  }

  /** Дописывает незавершённую строку, не накапливая больше предела. */
  #extend(segment: Uint8Array): void {
    if (segment.length === 0) {
      return;
    }

    if (this.#buffer.length + segment.length > MAX_JSONL_LINE_BYTES) {
      throw this.#fail(
        `line exceeds ${MAX_JSONL_LINE_BYTES} bytes`,
        this.#line + 1,
        "line_too_long",
      );
    }

    this.#buffer = concat(this.#buffer, segment);
  }

  async #emit(raw: Uint8Array): Promise<void> {
    const line = this.#line;
    const bytes =
      raw.at(-1) === CARRIAGE_RETURN ? raw.subarray(0, -1) : raw;
    let text: string;

    try {
      text = this.#text.decode(bytes);
    } catch {
      throw this.#fail(`invalid UTF-8`, line);
    }

    if (text.trim() === "") {
      return;
    }

    let value: unknown;

    try {
      value = JSON.parse(text);
    } catch {
      throw this.#fail(`invalid JSON`, line);
    }

    try {
      await this.#onEvent(value, line);
    } catch (error) {
      this.#failed = true;
      this.#failure = error;
      throw error;
    }
  }

  #fail(
    message: string,
    line: number,
    code: JsonlErrorCode = "codec_malformed_line",
  ): JsonlDecodeError {
    const error = new JsonlDecodeError(message, line, code);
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
