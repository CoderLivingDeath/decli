/** Разобранная SemVer-версия протокола. */
export interface ProtocolVersion {
  major: number;
  minor: number;
  patch: number;
}

/**
 * Возможности из handshake: точные типы событий (`execution.progress`)
 * или wildcard пространства имён (`execution.*`).
 */
export type CapabilitySet = readonly string[];

/** Общий конверт события из ADR-0003; не зависит от кодека и транспорта. */
export interface StreamEvent {
  seq: number;
  type: string;
  id: string;
  revision?: string;
  replyTo?: string;
  payload?: unknown;
}

/** Нагрузка первого события потока. */
export interface StreamHelloPayload {
  streamId: string;
  protocolVersion: string;
  capabilities: CapabilitySet;
}

/** `stream.hello` — событие, для которого протокол гарантирует форму нагрузки. */
export interface StreamHello extends StreamEvent {
  type: "stream.hello";
  payload: StreamHelloPayload;
}

/** Пространства имён событий, зарезервированные ADR-0003. */
export const EVENT_NAMESPACES = [
  "cli",
  "command",
  "script",
  "dependency",
  "storage",
  "workflow",
  "step",
  "execution",
  "stream",
] as const;

/** Каталог событий этапа 04: производитель и результат потока. */
export const STANDARD_EVENT_TYPES = [
  "stream.hello",
  "cli.create",
  "command.create",
  "script.create",
  "script.append",
  "script.seal",
  "dependency.declare",
  "command.bind",
  "command.commit",
  "stream.ready",
  "command.committed",
  "stream.warning",
  "stream.error",
  "stream.summary",
] as const;

/**
 * Приводит произвольное значение к конверту, игнорируя неизвестные поля.
 * Возвращает `undefined`, если обязательные поля отсутствуют или имеют неверный тип.
 */
export function readStreamEvent(value: unknown): StreamEvent | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const seq = record.seq;
  const type = record.type;
  const id = record.id;

  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) {
    return undefined;
  }
  if (typeof type !== "string" || type.length === 0) {
    return undefined;
  }
  if (typeof id !== "string" || id.length === 0) {
    return undefined;
  }

  const revision = record.revision;
  const replyTo = record.replyTo;

  if (revision !== undefined && typeof revision !== "string") {
    return undefined;
  }
  if (replyTo !== undefined && typeof replyTo !== "string") {
    return undefined;
  }

  const event: StreamEvent = { seq, type, id };

  if (revision !== undefined) {
    event.revision = revision;
  }
  if (replyTo !== undefined) {
    event.replyTo = replyTo;
  }
  if ("payload" in record) {
    event.payload = record.payload;
  }

  return event;
}