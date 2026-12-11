import type { Readable, Writable } from "node:stream";
import {
  CodecError,
  CborDecodeError,
  DEFAULT_CODEC,
  JsonlDecodeError,
  YamlDecodeError,
  decodeStream,
  encodeEvent,
  type CodecName,
} from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";
import {
  Assembler,
  AssemblyError,
  type AssemblerOptions,
  type AssemblyErrorCode,
  type AssemblyErrorDetails,
} from "@decli/streaming";
import { assertCodecAnnounced } from "./announcement";

export interface StdioTransportOptions {
  /** Стандартный вход процесса; по умолчанию `process.stdin`. */
  readonly input?: Readable;
  /** Стандартный вывод процесса; по умолчанию `process.stdout`. */
  readonly output?: Writable;
  /** Диагностика; по умолчанию `process.stderr`. */
  readonly diagnostics?: Writable;
  /** Кодек потока; по умолчанию JSONL, как в stage 04. */
  readonly codec?: CodecName;
}

/** Опции stdio-сеанса: транспорты плюс настройки сборки и подписи. */
export interface StreamSessionOptions
  extends StdioTransportOptions,
    AssemblerOptions {}

/** Остановка чтения после отклонённого события; ошибка уже в `assembler`. */
class SessionRejected extends Error {}

/** Позиция кодековой ошибки для `stream.error`. */
function codecErrorDetails(error: CodecError): AssemblyErrorDetails {
  if (error instanceof JsonlDecodeError) {
    return { line: error.line };
  }

  if (error instanceof CborDecodeError) {
    return { position: error.item };
  }

  if (error instanceof YamlDecodeError) {
    return { position: error.document };
  }

  return {};
}

/**
 * Связывает поток событий выбранного кодека со стандартными потоками процесса.
 * В stdout уходят только события кодека, человеческая диагностика — в stderr.
 */
export class StdioTransport {
  readonly #input: Readable;
  readonly #output: Writable;
  readonly #diagnostics: Writable;
  readonly #codec: CodecName;

  constructor(options: StdioTransportOptions = {}) {
    this.#input = options.input ?? process.stdin;
    this.#output = options.output ?? process.stdout;
    this.#diagnostics = options.diagnostics ?? process.stderr;
    this.#codec = options.codec ?? DEFAULT_CODEC;
  }

  get codec(): CodecName {
    return this.#codec;
  }

  /** Читает stdin до EOF, дожидаясь обработчика на каждом событии. */
  async read(
    onEvent: (value: unknown, position: number) => void | Promise<void>,
  ): Promise<void> {
    let checked = false;

    for await (const event of decodeStream(
      this.#input as AsyncIterable<Uint8Array | string>,
      { codec: this.#codec },
    )) {
      if (!checked) {
        assertCodecAnnounced(event.value, this.#codec);
        checked = true;
      }

      await onEvent(event.value, event.position);
    }
  }

  /** Пишет событие выбранным кодеком; при backpressure ждёт освобождения потока. */
  async write(event: StreamEvent): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#output.write(
        encodeEvent(event, { codec: this.#codec }),
        (error) => (error ? reject(error) : resolve()),
      );
    });
  }

  /** Дожидается сброса буфера вывода после последней записи. */
  async flush(): Promise<void> {
    if (this.#output.writableLength === 0 && !this.#output.writableNeedDrain) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      this.#output.write("", (error) => (error ? reject(error) : resolve()));
    });
  }

  /** Диагностика только в stderr, чтобы не ломать поток в stdout. */
  diagnostic(message: string): void {
    this.#diagnostics.write(message.endsWith("\n") ? message : `${message}\n`);
  }
}

/**
 * Один stdio-сеанс: поток stdin → ассемблер → поток stdout.
 * `stream.ready` идёт первым результатом (seq 1), `stream.summary` — последним,
 * в том числе после ошибки. По умолчанию кодек JSONL.
 * Возвращает код выхода: 0 — поток собран, 2 — отклонён, 1 — сбой хоста.
 */
export async function runStreamSession(
  options: StreamSessionOptions = {},
): Promise<number> {
  const assembler = new Assembler(options);
  const transport = new StdioTransport(options);
  let hostFailure: unknown;

  try {
    await transport.read(async (value, position) => {
      const acceptance = await assembler.accept(value, { position });

      for (const result of acceptance.results) {
        await transport.write(result);
      }

      if (acceptance.status === "rejected") {
        throw new SessionRejected();
      }
    });
  } catch (error) {
    if (error instanceof SessionRejected) {
      // Ошибка уже отправлена как stream.error.
    } else if (error instanceof CodecError) {
      for (const result of assembler.fail(
        new AssemblyError(
          error.code as AssemblyErrorCode,
          error.message,
          codecErrorDetails(error),
        ),
      )) {
        await transport.write(result);
      }
    } else {
      hostFailure = error;
    }
  }

  for (const result of assembler.finish().results) {
    await transport.write(result);
  }

  await transport.flush();

  const error = assembler.error;

  if (error !== undefined) {
    transport.diagnostic(`stream rejected: ${error.code}: ${error.message}`);
    return 2;
  }

  if (hostFailure !== undefined) {
    transport.diagnostic(`stream failed: ${String(hostFailure)}`);
    return 1;
  }

  return 0;
}
