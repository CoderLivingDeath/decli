/**
 * Общая ошибка любого кодека: стабильный код переносится в `stream.error`,
 * а конкретный подкласс добавляет позицию (строка, элемент или документ).
 */
export abstract class CodecError extends Error {
  abstract readonly code: string;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Кодек не поддержан или выбран вне известного набора. */
export class CodecSelectionError extends CodecError {
  readonly code = "codec_unsupported" as const;

  constructor(message: string) {
    super(message);
  }
}

/** Поток пришёл в кодеке, который handshake не объявил в capabilities. */
export class CodecNotAnnouncedError extends CodecError {
  readonly code = "codec_not_announced" as const;
  readonly codec: string;

  constructor(codec: string) {
    super(
      `codec ${codec} was not announced in stream.hello capabilities`,
    );
    this.codec = codec;
  }
}
