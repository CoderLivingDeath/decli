import type { Readable, Writable } from "node:stream";
import { JsonlDecoder, encodeJsonl, type JsonlEventHandler } from "@decli/codecs";
import type { StreamEvent } from "@decli/protocol";

export interface StdioTransportOptions {
  /** Стандартный ввод процесса; по умолчанию `process.stdin`. */
  readonly input?: Readable;
  /** Стандартный вывод процесса; по умолчанию `process.stdout`. */
  readonly output?: Writable;
  /** Диагностика; по умолчанию `process.stderr`. */
  readonly diagnostics?: Writable;
}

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
