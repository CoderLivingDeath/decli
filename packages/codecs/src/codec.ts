import type { StreamEvent } from "@decli/protocol";
import { CborDecoder, encodeCbor } from "./cbor";
import { CodecSelectionError } from "./errors";
import { JsonlDecoder, encodeJsonl } from "./jsonl";
import { YamlDecoder, encodeYaml } from "./yaml";

/** Кодек потока событий; JSONL остаётся поведением по умолчанию. */
export type CodecName = "jsonl" | "cbor" | "yaml";

export const DEFAULT_CODEC: CodecName = "jsonl";

export interface CodecOptions {
  readonly codec?: CodecName;
}

/** Один разобранный элемент и его позиция в потоке (строка, элемент, документ). */
export interface DecodedEvent {
  readonly value: unknown;
  readonly position: number;
}

/** Общая граница кодеков: кодирование в байты и инкрементальный разбор. */
export interface Codec {
  readonly name: CodecName;
  encode(event: StreamEvent): Uint8Array;
  decode(chunks: AsyncIterable<Uint8Array | string>): AsyncIterable<StreamEvent>;
}

export function isCodecName(value: string): value is CodecName {
  return value === "jsonl" || value === "cbor" || value === "yaml";
}

export function resolveCodec(options: CodecOptions = {}): Codec {
  return createCodec(options.codec ?? DEFAULT_CODEC);
}

function bytesOf(chunk: Uint8Array | string): Uint8Array {
  return typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
}

async function* decodeJsonl(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<DecodedEvent> {
  const queue: DecodedEvent[] = [];
  const decoder = new JsonlDecoder({
    onEvent: (value, line) => {
      queue.push({ value, position: line });
    },
  });

  for await (const chunk of chunks) {
    let failure: unknown;

    try {
      await decoder.push(bytesOf(chunk));
    } catch (error) {
      failure = error;
    }

    while (queue.length > 0) {
      yield queue.shift()!;
    }

    if (failure !== undefined) {
      throw failure;
    }
  }

  let failure: unknown;

  try {
    await decoder.end();
  } catch (error) {
    failure = error;
  }

  while (queue.length > 0) {
    yield queue.shift()!;
  }

  if (failure !== undefined) {
    throw failure;
  }
}

async function* decodeCbor(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<DecodedEvent> {
  const queue: DecodedEvent[] = [];
  const decoder = new CborDecoder({
    onEvent: (value, item) => {
      queue.push({ value, position: item });
    },
  });

  for await (const chunk of chunks) {
    let failure: unknown;

    try {
      await decoder.push(bytesOf(chunk));
    } catch (error) {
      failure = error;
    }

    while (queue.length > 0) {
      yield queue.shift()!;
    }

    if (failure !== undefined) {
      throw failure;
    }
  }

  let failure: unknown;

  try {
    await decoder.end();
  } catch (error) {
    failure = error;
  }

  while (queue.length > 0) {
    yield queue.shift()!;
  }

  if (failure !== undefined) {
    throw failure;
  }
}

async function* decodeYaml(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<DecodedEvent> {
  const queue: DecodedEvent[] = [];
  const decoder = new YamlDecoder({
    onEvent: (value, document) => {
      queue.push({ value, position: document });
    },
  });

  for await (const chunk of chunks) {
    let failure: unknown;

    try {
      await decoder.push(bytesOf(chunk));
    } catch (error) {
      failure = error;
    }

    while (queue.length > 0) {
      yield queue.shift()!;
    }

    if (failure !== undefined) {
      throw failure;
    }
  }

  let failure: unknown;

  try {
    await decoder.end();
  } catch (error) {
    failure = error;
  }

  while (queue.length > 0) {
    yield queue.shift()!;
  }

  if (failure !== undefined) {
    throw failure;
  }
}

/**
 * Инкрементальный разбор выбранного кодека с сохранением позиции.
 * Ошибка терминальна: элементы после неё не выдаются.
 */
export async function* decodeStream(
  chunks: AsyncIterable<Uint8Array | string>,
  options: CodecOptions = {},
): AsyncGenerator<DecodedEvent> {
  switch (options.codec ?? DEFAULT_CODEC) {
    case "jsonl":
      yield* decodeJsonl(chunks);
      return;
    case "cbor":
      yield* decodeCbor(chunks);
      return;
    case "yaml":
      yield* decodeYaml(chunks);
      return;
    default:
      // TypeScript сузил union; сюда попадает только значение из JS.
      throw new CodecSelectionError(
        `unsupported codec ${String(options.codec)}`,
      );
  }
}

/** Кодирует событие выбранным кодеком; JSONL даёт те же байты, что и раньше. */
export function encodeEvent(
  event: StreamEvent,
  options: CodecOptions = {},
): Uint8Array {
  switch (options.codec ?? DEFAULT_CODEC) {
    case "jsonl":
      return new TextEncoder().encode(encodeJsonl(event));
    case "cbor":
      return encodeCbor(event);
    case "yaml":
      return encodeYaml(event);
    default:
      throw new CodecSelectionError(
        `unsupported codec ${String(options.codec)}`,
      );
  }
}

async function* eventsOf(
  decoded: AsyncIterable<DecodedEvent>,
): AsyncGenerator<StreamEvent> {
  for await (const event of decoded) {
    yield event.value as StreamEvent;
  }
}

/** Кодек с общими операциями; JSONL сохраняет прежние `encodeJsonl`/`JsonlDecoder`. */
export function createCodec(name: CodecName = DEFAULT_CODEC): Codec {
  return {
    name,
    encode(event) {
      return encodeEvent(event, { codec: name });
    },
    decode(chunks) {
      return eventsOf(decodeStream(chunks, { codec: name }));
    },
  };
}
