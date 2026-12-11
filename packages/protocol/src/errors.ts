/** Стабильные коды ошибок протокола; не меняют смысл внутри major-версии. */
export type ProtocolErrorCode =
  | "invalid_event"
  | "handshake_missing"
  | "handshake_duplicate"
  | "handshake_invalid"
  | "protocol_version_mismatch"
  | "sequence_gap"
  | "sequence_duplicate"
  | "unknown_event_type"
  | "event_id_conflict";

/** Контекст ошибки: поток, ожидаемый seq, позиция события и его id. */
export interface ProtocolErrorContext {
  streamId?: string;
  expectedSeq?: number;
  position?: number;
  eventId?: string;
}

/** Ошибка валидации потока, пригодная для переноса в `stream.error`. */
export class ProtocolError extends Error {
  readonly code: ProtocolErrorCode;
  readonly streamId?: string;
  readonly expectedSeq?: number;
  readonly position?: number;
  readonly eventId?: string;

  constructor(
    code: ProtocolErrorCode,
    message: string,
    context: ProtocolErrorContext = {},
  ) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
    this.streamId = context.streamId;
    this.expectedSeq = context.expectedSeq;
    this.position = context.position;
    this.eventId = context.eventId;
  }

  toJSON(): {
    code: ProtocolErrorCode;
    message: string;
    streamId?: string;
    expectedSeq?: number;
    position?: number;
    eventId?: string;
  } {
    const result: {
      code: ProtocolErrorCode;
      message: string;
      streamId?: string;
      expectedSeq?: number;
      position?: number;
      eventId?: string;
    } = { code: this.code, message: this.message };

    if (this.streamId !== undefined) {
      result.streamId = this.streamId;
    }
    if (this.expectedSeq !== undefined) {
      result.expectedSeq = this.expectedSeq;
    }
    if (this.position !== undefined) {
      result.position = this.position;
    }
    if (this.eventId !== undefined) {
      result.eventId = this.eventId;
    }

    return result;
  }
}