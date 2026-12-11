import { NAME_PATTERN, commandSchema, type CommandSpec } from "@decli/schema";

/** Язык скрипта из `script.create`. */
export type ScriptLanguage = "ts" | "js";

/** Ссылка на экспорт запечатанного скрипта из `command.bind`. */
export interface ScriptRef {
  readonly scriptId: string;
  readonly exportName: string;
}

/** Состояние скрипта внутри собираемой команды. */
export interface ScriptState {
  readonly id: string;
  readonly language: ScriptLanguage;
  readonly chunks: string[];
  sealed: boolean;
  /** Склеенные байты; появляются только после `script.seal`. */
  source?: string;
}

/** Стадия жизненного цикла команды. */
export type CommandStatus = "created" | "bound" | "pending" | "committed";

/** Собираемая команда; реестр видит её только после commit. */
export interface CommandState {
  readonly id: string;
  readonly spec: CommandSpec;
  readonly group: boolean;
  readonly scripts: Map<string, ScriptState>;
  handler?: ScriptRef;
  validate?: ScriptRef;
  status: CommandStatus;
  /** Сколько ревизий уже определено для команды. */
  revisions: number;
  /** Идентификатор ревизии, ждущей зависимостей. */
  pendingRevision?: string;
}

/** Объявление CLI из `cli.create`. */
export interface CliDefinition {
  readonly name: string;
  readonly description?: string;
}

export type AssemblyErrorCode =
  | "invalid_event"
  | "handshake_missing"
  | "handshake_duplicate"
  | "handshake_invalid"
  | "protocol_version_mismatch"
  | "sequence_gap"
  | "sequence_duplicate"
  | "unknown_event_type"
  | "event_id_conflict"
  | "cli_missing"
  | "cli_exists"
  | "duplicate_command"
  | "duplicate_script"
  | "unknown_target"
  | "script_sealed"
  | "script_unsealed"
  | "command_unbound"
  | "command_committed"
  | "dependency_conflict"
  | "dependency_cycle"
  | "dependency_unresolved"
  | "invalid_payload"
  | "chunk_too_long"
  | "line_too_long"
  | "codec_malformed_line"
  | "codec_malformed_item"
  | "codec_truncated_item"
  | "codec_unsupported_item"
  | "codec_item_too_long"
  | "codec_malformed_document"
  | "codec_unsupported_construct"
  | "codec_duplicate_key"
  | "codec_document_too_long"
  | "codec_not_announced"
  | "revision_digest_mismatch"
  | "revision_signature_required"
  | "revision_key_unknown"
  | "revision_signature_invalid"
  | "revision_unknown";

/** Детали ошибки для `stream.error`. */
export interface AssemblyErrorDetails {
  readonly eventId?: string;
  readonly commandId?: string;
  readonly expected?: number | string;
  readonly position?: number;
  readonly line?: number;
}

/** Ошибка сборки со стабильным кодом из design D10. */
export class AssemblyError extends Error {
  readonly code: AssemblyErrorCode;
  readonly details: AssemblyErrorDetails;

  constructor(
    code: AssemblyErrorCode,
    message: string,
    details: AssemblyErrorDetails = {},
  ) {
    super(message);
    this.name = "AssemblyError";
    this.code = code;
    this.details = details;
  }

  toJSON(): { code: AssemblyErrorCode; message: string } & AssemblyErrorDetails {
    return { code: this.code, message: this.message, ...this.details };
  }
}

/** Читает нагрузку события как объект; массивы и примитивы отклоняются. */
export function readPayload(payload: unknown, eventId: string): Record<string, unknown> {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AssemblyError("invalid_payload", `event ${eventId} must carry an object payload`, {
      eventId,
    });
  }

  return payload as Record<string, unknown>;
}

export function readString(
  record: Record<string, unknown>,
  field: string,
  eventId: string,
): string {
  const value = record[field];

  if (typeof value !== "string" || value.length === 0) {
    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId} requires a non-empty string "${field}"`,
      { eventId },
    );
  }

  return value;
}

/** Имя CLI и команды обязаны совпадать с именем из схемы конфига. */
export function readName(
  record: Record<string, unknown>,
  field: string,
  eventId: string,
): string {
  const value = readString(record, field, eventId);

  if (!NAME_PATTERN.test(value)) {
    throw new AssemblyError(
      "invalid_payload",
      `"${field}" must be kebab-case, e.g. "my-command"`,
      { eventId },
    );
  }

  return value;
}

export function readOptionalString(
  record: Record<string, unknown>,
  field: string,
  eventId: string,
): string | undefined {
  const value = record[field];

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId} requires a string "${field}" when present`,
      { eventId },
    );
  }

  return value;
}

/**
 * Проверяет `spec` события `command.create` существующей схемой команды.
 * `handler`/`validate` в spec запрещены: их задаёт только `command.bind`.
 */
export function parseCommandSpec(value: unknown, eventId: string): CommandSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AssemblyError("invalid_payload", `event ${eventId} requires an object "spec"`, {
      eventId,
    });
  }

  const record = value as Record<string, unknown>;

  if (record.handler !== undefined || record.validate !== undefined) {
    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId}: "spec" must not contain handler or validate`,
      { eventId },
    );
  }

  const candidate =
    record.commands === undefined ? { ...record, handler: "./stream.ts#handler" } : record;
  const parsed = commandSchema.safeParse(candidate);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join(".") ?? "";
    const message = issue?.message ?? "invalid command spec";

    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId}: invalid spec${path === "" ? "" : ` at ${path}`}: ${message}`,
      { eventId },
    );
  }

  const spec: CommandSpec = { ...parsed.data };
  delete spec.handler;
  delete spec.validate;
  return spec;
}

const EXPORT_PATTERN = /^(default|[A-Za-z_$][A-Za-z0-9_$]*)$/;

/** Разбирает `{scriptId, export}` из `command.bind`. */
export function parseScriptRef(value: unknown, eventId: string): ScriptRef {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId} requires a {scriptId, export} reference`,
      { eventId },
    );
  }

  const record = value as Record<string, unknown>;
  const scriptId = readString(record, "scriptId", eventId);
  const exportName = readString(record, "export", eventId);

  if (!EXPORT_PATTERN.test(exportName)) {
    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId}: "${exportName}" is not a valid export name`,
      { eventId },
    );
  }

  return { scriptId, exportName };
}

export function parseLanguage(value: unknown, eventId: string): ScriptLanguage {
  if (value === "ts" || value === "js") {
    return value;
  }

  throw new AssemblyError(
    "invalid_payload",
    `event ${eventId}: "language" must be "ts" or "js"`,
    { eventId },
  );
}

/**
 * Новая ревизия продолжает нумерацию: идентификатор ревизии не повторяется.
 */
export function createCommandState(
  id: string,
  spec: CommandSpec,
  revisions = 0,
): CommandState {
  return {
    id,
    spec,
    group: spec.commands !== undefined,
    scripts: new Map(),
    status: "created",
    revisions,
  };
}

/** Запечатывает скрипт один раз; повторный seal и append отклоняются. */
export function sealScript(script: ScriptState, eventId: string): void {
  if (script.sealed) {
    throw new AssemblyError(
      "script_sealed",
      `script "${script.id}" is already sealed`,
      { eventId },
    );
  }

  script.source = script.chunks.join("");
  script.sealed = true;
}
