import type { Readable, Writable } from "node:stream";
import {
  JsonlDecodeError,
  JsonlDecoder,
  encodeJsonl,
  type JsonlEventHandler,
} from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";
import { Assembler, AssemblyError, type AssemblerOptions } from "@decli/streaming";

export interface StdioTransportOptions {
  /** Стандартный ввод процесса; по умолчанию `process.stdin`. */
  readonly input?: Readable;
  /** Стандартный вывод процесса; по умолчанию `process.stdout`. */
  readonly output?: Writable;
  /** Диагностика; по умолчанию `process.stderr`. */
  readonly diagnostics?: Writable;
}

/** Опции stdio-сеанса: транспорты плюс настройки сборки и подписи. */
export interface StreamSessionOptions
  extends StdioTransportOptions,
    AssemblerOptions {}

/** Остановка чтения после отклонённого события; ошибка уже в `assembler`. */
class SessionRejected extends Error {}

/**
 * Связывает JSONL-поток событий со стандартными потоками процесса.
 * В stdout уходят только строки JSONL, человеческая диагностика — в stderr.
 */
export class StdioTransport {
  readonly #input: Readable;
  readonly #output: Writable;
  readonly #diagnostics: Writable;

  constructor(options: StdioTransportOptions = {}) {
    this.#input = options.input ?? process.stdin;
    this.#output = options.output ?? process.stdout;
    this.#diagnostics = options.diagnostics ?? process.stderr;
  }

  /** Читает stdin до EOF, дожидаясь обработчика на каждом событии. */
  async read(onEvent: JsonlEventHandler): Promise<void> {
    const decoder = new JsonlDecoder({ onEvent });

    for await (const chunk of this.#input) {
      await decoder.push(chunk as string | Uint8Array);
    }

    await decoder.end();
  }

  /** Пишет событие одной строкой; при backpressure ждёт освобождения потока. */
  async write(event: StreamEvent): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#output.write(encodeJsonl(event), (error) =>
        error ? reject(error) : resolve(),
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

  /** Диагностика только в stderr, чтобы не ломать JSONL в stdout. */
  diagnostic(message: string): void {
    this.#diagnostics.write(message.endsWith("\n") ? message : `${message}\n`);
  }
}

/**
 * Один stdio-сеанс: JSONL stdin → ассемблер → JSONL stdout.
 * `stream.ready` идёт первым результатом (seq 1), `stream.summary` — последним,
 * в том числе после ошибки.
 * Возвращает код выхода: 0 — поток собран, 2 — отклонён, 1 — сбой хоста.
 */
export async function runStreamSession(
  options: StreamSessionOptions = {},
): Promise<number> {
  const assembler = new Assembler(options);
  const transport = new StdioTransport(options);
  let hostFailure: unknown;

  try {
    await transport.read(async (value, line) => {
      const acceptance = await assembler.accept(value, { position: line });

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
    } else if (error instanceof JsonlDecodeError) {
      for (const result of assembler.fail(
        new AssemblyError(error.code, error.message, { line: error.line }),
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
