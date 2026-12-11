import {
  EVENT_NAMESPACES,
  STANDARD_EVENT_TYPES,
  readStreamEvent,
  type CapabilitySet,
  type ProtocolVersion,
  type StreamEvent,
  type StreamHello,
  type StreamHelloPayload,
} from "./envelope";
import { ProtocolError, type ProtocolErrorCode } from "./errors";
import { ReplayGuard, checkSequence, expectedSequence } from "./sequence";

/** Версия, с которой работает потребитель по умолчанию. */
export const PROTOCOL_VERSION = "1.0.0";

const VERSION_PATTERN = /^(\d+)\.(\d+)(?:\.(\d+))?$/;

/** Разбирает SemVer; допускает сокращённую запись `major.minor` из спецификации. */
export function parseProtocolVersion(input: string): ProtocolVersion | undefined {
  const match = VERSION_PATTERN.exec(input);

  if (!match) {
    return undefined;
  }

  const major = match[1];
  const minor = match[2];

  if (major === undefined || minor === undefined) {
    return undefined;
  }

  return {
    major: Number(major),
    minor: Number(minor),
    patch: match[3] === undefined ? 0 : Number(match[3]),
  };
}

/** Совместимы только одинаковые major-версии. */
export function isCompatibleProtocolVersion(
  input: string | ProtocolVersion,
  supported: string | ProtocolVersion = PROTOCOL_VERSION,
): boolean {
  const version = typeof input === "string" ? parseProtocolVersion(input) : input;
  const base = typeof supported === "string" ? parseProtocolVersion(supported) : supported;

  return version !== undefined && base !== undefined && version.major === base.major;
}

function knownNamespace(type: string): boolean {
  const dot = type.indexOf(".");

  if (dot <= 0) {
    return false;
  }

  return (EVENT_NAMESPACES as readonly string[]).includes(type.slice(0, dot));
}

/** Кодеки, которые можно объявить в handshake; JSONL не требует capability. */
export type CodecCapabilityName = "cbor" | "yaml";

const CODEC_CAPABILITY = /^codec\.(cbor|yaml)$/;

export function codecCapability(codec: CodecCapabilityName): string {
  return `codec.${codec}`;
}

export function isCodecCapability(capability: string): boolean {
  return CODEC_CAPABILITY.test(capability);
}

/** Потребитель принимает объявленный кодек только при точном совпадении capability. */
export function announcesCodec(
  capabilities: CapabilitySet,
  codec: CodecCapabilityName,
): boolean {
  return capabilities.includes(codecCapability(codec));
}

/** Незнакомые возможности игнорируются; кодеки сохраняются, но не допускают типы событий. */
export function negotiateCapabilities(announced: CapabilitySet): string[] {
  return announced.filter(
    (capability) => knownNamespace(capability) || isCodecCapability(capability),
  );
}

function matchesCapability(type: string, capability: string): boolean {
  return capability.endsWith(".*")
    ? type.startsWith(capability.slice(0, -1))
    : type === capability;
}

/** Стандартный каталог плюс типы, объявленные в handshake. */
export function isAcceptedEventType(
  type: string,
  capabilities: CapabilitySet,
): boolean {
  if ((STANDARD_EVENT_TYPES as readonly string[]).includes(type)) {
    return true;
  }

  return capabilities.some(
    (capability) =>
      !isCodecCapability(capability) && matchesCapability(type, capability),
  );
}

function readHelloPayload(value: unknown): StreamHelloPayload | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const streamId = record.streamId;
  const protocolVersion = record.protocolVersion;
  const capabilities = record.capabilities;

  if (typeof streamId !== "string" || streamId.length === 0) {
    return undefined;
  }
  if (typeof protocolVersion !== "string") {
    return undefined;
  }
  if (!Array.isArray(capabilities)) {
    return undefined;
  }

  const announced: string[] = [];

  for (const capability of capabilities) {
    if (typeof capability !== "string") {
      return undefined;
    }
    announced.push(capability);
  }

  return { streamId, protocolVersion, capabilities: announced };
}

/** Проверяет форму `stream.hello` и возвращает событие с типизированной нагрузкой. */
export function parseStreamHello(event: StreamEvent): StreamHello | undefined {
  if (event.type !== "stream.hello") {
    return undefined;
  }

  const payload = readHelloPayload(event.payload);

  if (payload === undefined) {
    return undefined;
  }

  return { ...event, type: "stream.hello", payload };
}

export interface StreamSessionOptions {
  /** Версия, которую поддерживает потребитель; по умолчанию `1.0.0`. */
  protocolVersion?: string;
}

export type StreamAcceptance =
  | { status: "hello"; event: StreamHello; capabilities: readonly string[] }
  | { status: "applied"; event: StreamEvent }
  | {
      status: "duplicate";
      event: StreamEvent;
      warning: { code: "event_duplicate"; message: string };
    }
  | { status: "rejected"; error: ProtocolError };

/**
 * Валидирует события одного потока: handshake, SemVer, seq, возможности и replay.
 * Состояние меняется только после успешной проверки события.
 */
export class StreamSession {
  readonly supportedProtocolVersion: ProtocolVersion;

  readonly #replay = new ReplayGuard();
  #hello: StreamHello | undefined;
  #capabilities: readonly string[] = [];
  #lastSeq: number | undefined;
  #position = 0;

  constructor(options: StreamSessionOptions = {}) {
    const version = options.protocolVersion ?? PROTOCOL_VERSION;
    const supported = parseProtocolVersion(version);

    if (supported === undefined) {
      throw new Error(`invalid protocol version: ${version}`);
    }

    this.supportedProtocolVersion = supported;
  }

  get hello(): StreamHello | undefined {
    return this.#hello;
  }

  get streamId(): string | undefined {
    return this.#hello?.payload.streamId;
  }

  get capabilities(): readonly string[] {
    return this.#capabilities;
  }

  get lastSeq(): number | undefined {
    return this.#lastSeq;
  }

  /**
   * Принимает очередное событие.
   * `position` — номер события в потоке (строка/индекс), по умолчанию — порядок вызова.
   */
  accept(input: unknown, options: { position?: number } = {}): StreamAcceptance {
    this.#position += 1;
    const position = options.position ?? this.#position;

    const event = readStreamEvent(input);

    if (event === undefined) {
      return this.#reject(
        "invalid_event",
        "event is not a valid stream envelope",
        { position },
      );
    }

    if (this.#hello === undefined) {
      return this.#acceptFirst(event, position);
    }

    if (event.type === "stream.hello") {
      return this.#reject(
        "handshake_duplicate",
        "stream.hello must appear exactly once at the start of the stream",
        { position, eventId: event.id, streamId: this.streamId },
      );
    }

    const streamId = this.streamId ?? "";

    switch (this.#replay.check(streamId, event)) {
      case "conflict":
        return this.#reject(
          "event_id_conflict",
          `event id ${event.id} was already applied with different content`,
          { position, eventId: event.id, streamId },
        );
      case "replay":
        return {
          status: "duplicate",
          event,
          warning: {
            code: "event_duplicate",
            message: `event ${event.id} at seq ${event.seq} was already applied`,
          },
        };
      case "new":
        break;
    }

    const verdict = checkSequence(event.seq, this.#lastSeq);

    if (verdict !== "ok") {
      const expected = expectedSequence(this.#lastSeq);

      return this.#reject(
        verdict === "gap" ? "sequence_gap" : "sequence_duplicate",
        `expected seq ${expected}, received ${event.seq}`,
        { position, eventId: event.id, streamId, expectedSeq: expected },
      );
    }

    if (!isAcceptedEventType(event.type, this.#capabilities)) {
      return this.#reject(
        "unknown_event_type",
        `event type ${event.type} is neither standard nor announced`,
        { position, eventId: event.id, streamId },
      );
    }

    this.#lastSeq = event.seq;
    this.#replay.record(streamId, event);

    return { status: "applied", event };
  }

  #acceptFirst(event: StreamEvent, position: number): StreamAcceptance {
    if (event.type !== "stream.hello") {
      return this.#reject(
        "handshake_missing",
        "stream must begin with stream.hello at seq 1",
        { position, eventId: event.id, expectedSeq: 1 },
      );
    }

    if (event.seq !== 1) {
      return this.#reject(
        "sequence_gap",
        `expected seq 1, received ${event.seq}`,
        { position, eventId: event.id, expectedSeq: 1 },
      );
    }

    const hello = parseStreamHello(event);

    if (hello === undefined) {
      return this.#reject(
        "handshake_invalid",
        "stream.hello must carry streamId, protocolVersion and capabilities",
        { position, eventId: event.id },
      );
    }

    const version = parseProtocolVersion(hello.payload.protocolVersion);

    if (version === undefined) {
      return this.#reject(
        "handshake_invalid",
        `protocolVersion ${hello.payload.protocolVersion} is not a valid SemVer value`,
        {
          position,
          eventId: event.id,
          streamId: hello.payload.streamId,
        },
      );
    }

    if (version.major !== this.supportedProtocolVersion.major) {
      return this.#reject(
        "protocol_version_mismatch",
        `protocol ${hello.payload.protocolVersion} is incompatible with ${this.supportedProtocolVersion.major}.x`,
        {
          position,
          eventId: event.id,
          streamId: hello.payload.streamId,
        },
      );
    }

    this.#hello = hello;
    this.#capabilities = negotiateCapabilities(hello.payload.capabilities);
    this.#lastSeq = hello.seq;
    this.#replay.record(hello.payload.streamId, hello);

    return {
      status: "hello",
      event: hello,
      capabilities: this.#capabilities,
    };
  }

  #reject(
    code: ProtocolErrorCode,
    message: string,
    context: {
      position: number;
      streamId?: string;
      expectedSeq?: number;
      eventId?: string;
    },
  ): StreamAcceptance {
    return {
      status: "rejected",
      error: new ProtocolError(code, message, context),
    };
  }
}