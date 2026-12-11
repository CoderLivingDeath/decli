import type { StreamEvent } from "@decli/protocol";

/** Код ошибки кодека, переносимый в `stream.error`. */
export type JsonlErrorCode = "codec_malformed_line";

/** Ошибка разбора JSONL-строки; номер строки считается с единицы. */
export class JsonlDecodeError extends Error {
  readonly code: JsonlErrorCode = "codec_malformed_line";
  readonly line: number;

  constructor(message: string, line: number) {
    super(`line ${line}: ${message}`);
    this.name = "JsonlDecodeError";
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
    this.#buffer = concat(
      this.#buffer,
      typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk,
    );
    await this.#drain();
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

  async #drain(): Promise<void> {
    let start = 0;

    for (;;) {
      const end = this.#buffer.indexOf(NEWLINE, start);

      if (end < 0) {
        break;
      }

      const line = this.#buffer.subarray(start, end);
      start = end + 1;
      this.#line += 1;
      await this.#emit(line);
    }

    if (start > 0) {
      this.#buffer = this.#buffer.slice(start);
    }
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

  #fail(message: string, line: number): JsonlDecodeError {
    const error = new JsonlDecodeError(message, line);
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
