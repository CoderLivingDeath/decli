import {
  StreamSession,
  type ProtocolError,
  type StreamEvent,
  type StreamHello,
  type StreamSessionOptions,
} from "@decli/protocol";
import type { CliConfig } from "@decli/schema";
import { DependencyGraph } from "./dependencies";
import {
  AssemblyError,
  createCommandState,
  parseCommandSpec,
  parseLanguage,
  parseScriptRef,
  readName,
  readOptionalString,
  readPayload,
  readString,
  sealScript,
  type CliDefinition,
  type CommandState,
  type ScriptRef,
  type ScriptState,
} from "./lifecycle";
import {
  materializeRevision as materialize,
  type MaterializedRevision,
} from "./materialize";
import { CommandRegistry, type SealedScript } from "./registry";
import {
  RevisionError,
  RevisionStore,
  assertDigest,
  scriptDigest,
  type Revision,
  type RevisionSignature,
  type SignaturePolicy,
} from "./revisions";

/** Предел одного чанка `script.append` в байтах UTF-8. */
export const MAX_SCRIPT_CHUNK_BYTES = 256 * 1024;

/** Поля результата `stream.ready`. */
export interface ReadyPayload {
  readonly streamId: string;
  readonly protocolVersion: string;
  readonly capabilities: readonly string[];
}

/** Поля результата `command.committed`. */
export interface CommittedPayload {
  readonly commandId: string;
  readonly name: string;
  readonly revision: string;
}

/** Поля `stream.warning`. */
export interface WarningPayload {
  readonly code: "event_duplicate";
  readonly message: string;
}

/** Поля `stream.error`. */
export interface ErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface SummaryCommand {
  readonly commandId: string;
  readonly name: string;
  readonly revision: string;
}

export interface SummaryRevision {
  readonly commandId: string;
  readonly revision: string;
}

export interface SummaryPending {
  readonly commandId: string;
  readonly dependencies: readonly string[];
}

/** Поля `stream.summary`. */
export interface SummaryPayload {
  readonly streamId: string;
  readonly commands: readonly SummaryCommand[];
  readonly revisions: readonly SummaryRevision[];
  readonly pending: readonly SummaryPending[];
}

export type StreamResultType =
  | "stream.ready"
  | "command.committed"
  | "stream.warning"
  | "stream.error"
  | "stream.summary";

export type StreamResultPayload =
  | ReadyPayload
  | CommittedPayload
  | WarningPayload
  | ErrorPayload
  | SummaryPayload;

/** Событие результата, которое транспорт отдаёт производителю. */
export interface StreamResultEvent {
  readonly seq: number;
  readonly type: StreamResultType;
  readonly id: string;
  readonly replyTo?: string;
  readonly payload: StreamResultPayload;
}

export type AssemblyAcceptance =
  | {
      readonly status: "hello";
      readonly event: StreamHello;
      readonly capabilities: readonly string[];
      readonly results: readonly StreamResultEvent[];
    }
  | {
      readonly status: "applied";
      readonly event: StreamEvent;
      readonly results: readonly StreamResultEvent[];
    }
  | {
      readonly status: "duplicate";
      readonly event: StreamEvent;
      readonly warning: WarningPayload;
      readonly results: readonly StreamResultEvent[];
    }
  | {
      readonly status: "rejected";
      readonly error: AssemblyError;
      readonly results: readonly StreamResultEvent[];
    };

export interface AssemblyFinish {
  readonly status: "ok" | "rejected";
  readonly error?: AssemblyError;
  readonly summary: StreamResultEvent;
  readonly results: readonly StreamResultEvent[];
}

export interface AssemblerOptions extends StreamSessionOptions {
  /** Политика подписи ревизии; по умолчанию `ignore`. */
  readonly signaturePolicy?: SignaturePolicy;
  /** Доверенные Ed25519-ключи как raw-байты, по `keyId`. */
  readonly trustedKeys?: Readonly<Record<string, Uint8Array>>;
}

/**
 * Собирает приложение из событий потока и наполняет реестр только по commit.
 * Транспорт сюда не входит: события приходят готовыми объектами конверта.
 */
export class Assembler {
  readonly session: StreamSession;
  readonly registry = new CommandRegistry();
  readonly revisions: RevisionStore;

  readonly #dependencies = new DependencyGraph();
  readonly #commands = new Map<string, CommandState>();
  readonly #results: StreamResultEvent[] = [];
  #cli: CliDefinition | undefined;
  #streamId: string | undefined;
  #protocolVersion: string | undefined;
  #resultSeq = 0;
  #failed: AssemblyError | undefined;
  #summary: StreamResultEvent | undefined;

  constructor(options: AssemblerOptions = {}) {
    this.session = new StreamSession(options);
    this.revisions = new RevisionStore(options);
  }

  get cli(): CliDefinition | undefined {
    return this.#cli;
  }

  get streamId(): string | undefined {
    return this.#streamId;
  }

  get results(): readonly StreamResultEvent[] {
    return this.#results;
  }

  get error(): AssemblyError | undefined {
    return this.#failed;
  }

  get commands(): readonly CommandState[] {
    return [...this.#commands.values()];
  }

  /** Код выхода потока: 0 — собрано, 2 — любое отклонение. */
  get exitCode(): number {
    return this.#failed === undefined ? 0 : 2;
  }

  /** Фиксирует фатальную ошибку транспорта (например, кодека) один раз. */
  fail(error: AssemblyError): readonly StreamResultEvent[] {
    if (this.#failed !== undefined) {
      return [];
    }

    const start = this.#results.length;
    this.#fail(error);
    return this.#results.slice(start);
  }

  /** Конфиг Core для help и dispatch; команды появляются только после commit. */
  toCliConfig(): CliConfig {
    if (this.#cli === undefined) {
      throw new AssemblyError("cli_missing", "stream does not declare a CLI yet");
    }

    return this.registry.toCliConfig(this.#cli);
  }

  /** Ревизия для запуска: `latest` или явный `sha256:...`; только из реестра. */
  resolveRevision(commandId: string, reference = "latest"): Revision | undefined {
    const registered = this.registry.resolve(commandId);

    if (registered === undefined) {
      return undefined;
    }

    const target = reference === "latest" ? registered.revision : reference;

    return this.registry.revisions(commandId).some((entry) => entry.revision === target)
      ? this.revisions.resolve(commandId, target)
      : undefined;
  }

  /** Проверенная ревизия для запуска; дальнейшие коммиты её не меняют. */
  async pinRevision(commandId: string, reference = "latest"): Promise<Revision> {
    const revision = this.resolveRevision(commandId, reference);

    if (revision === undefined) {
      throw new RevisionError(
        "revision_unknown",
        `revision "${reference}" is not committed for command "${commandId}"`,
        { commandId },
      );
    }

    return this.revisions.verify(revision);
  }

  /**
   * Проверяет и материализует закоммиченную ревизию в уникальный temp-каталог.
   * Вызывающий обязан удалить каталог через `cleanup()`.
   */
  materializeRevision(
    commandId: string,
    reference = "latest",
    dir?: string,
  ): Promise<MaterializedRevision> {
    return materialize(this.registry, this.revisions, commandId, reference, {
      ...(dir === undefined ? {} : { dir }),
      ...(this.#cli === undefined ? {} : { name: this.#cli.name }),
    });
  }

  /** Принимает одно событие; при отказе состояние не меняется. */
  async accept(input: unknown, options: { position?: number } = {}): Promise<AssemblyAcceptance> {
    if (this.#failed !== undefined) {
      return { status: "rejected", error: this.#failed, results: [] };
    }

    const start = this.#results.length;
    const acceptance = this.session.accept(input, options);

    switch (acceptance.status) {
      case "hello": {
        this.#streamId = acceptance.event.payload.streamId;
        this.#protocolVersion = acceptance.event.payload.protocolVersion;
        this.#emit("stream.ready", {
          streamId: acceptance.event.payload.streamId,
          protocolVersion: acceptance.event.payload.protocolVersion,
          capabilities: acceptance.capabilities,
        });

        return {
          status: "hello",
          event: acceptance.event,
          capabilities: acceptance.capabilities,
          results: this.#results.slice(start),
        };
      }
      case "duplicate": {
        const warning: WarningPayload = {
          code: acceptance.warning.code,
          message: acceptance.warning.message,
        };
        this.#emit("stream.warning", warning, acceptance.event.id);

        return {
          status: "duplicate",
          event: acceptance.event,
          warning,
          results: this.#results.slice(start),
        };
      }
      case "rejected": {
        const error = fromProtocolError(acceptance.error);
        this.#fail(error);

        return {
          status: "rejected",
          error,
          results: this.#results.slice(start),
        };
      }
      case "applied": {
        try {
          await this.#apply(acceptance.event);
        } catch (error) {
          const assemblyError =
            error instanceof AssemblyError
              ? error
              : error instanceof RevisionError
                ? fromRevisionError(error, acceptance.event.id)
                : new AssemblyError("invalid_event", String(error), {
                    eventId: acceptance.event.id,
                  });
          this.#fail(assemblyError);

          return {
            status: "rejected",
            error: assemblyError,
            results: this.#results.slice(start),
          };
        }

        return {
          status: "applied",
          event: acceptance.event,
          results: this.#results.slice(start),
        };
      }
    }
  }

  /**
   * Завершает поток: незакрытые зависимости — ошибка, затем всегда summary.
   */
  finish(): AssemblyFinish {
    if (this.#summary !== undefined) {
      return {
        status: this.#failed === undefined ? "ok" : "rejected",
        ...(this.#failed === undefined ? {} : { error: this.#failed }),
        summary: this.#summary,
        results: [],
      };
    }

    const start = this.#results.length;

    if (this.#failed === undefined) {
      const pending = [...this.#commands.values()].filter(
        (command) => command.status === "pending",
      );
      const first = pending[0];

      if (first !== undefined) {
        const dependencies = [...this.#dependencies.dependenciesOf(first.id)];

        this.#fail(
          new AssemblyError(
            "dependency_unresolved",
            `command "${first.id}" is still waiting for ${dependencies.join(", ")}`,
            { commandId: first.id },
          ),
        );
      }
    }

    const summary = this.#emitSummary();

    return {
      status: this.#failed === undefined ? "ok" : "rejected",
      ...(this.#failed === undefined ? {} : { error: this.#failed }),
      summary,
      results: this.#results.slice(start),
    };
  }

  async #apply(event: StreamEvent): Promise<void> {
    switch (event.type) {
      case "cli.create":
        this.#createCli(event);
        return;
      case "command.create":
        this.#createCommand(event);
        return;
      case "script.create":
        this.#createScript(event);
        return;
      case "script.append":
        this.#appendScript(event);
        return;
      case "script.seal":
        this.#sealScript(event);
        return;
      case "dependency.declare":
        this.#declareDependency(event);
        return;
      case "command.bind":
        this.#bindCommand(event);
        return;
      case "command.commit":
        await this.#commitCommand(event);
        return;
      default:
        throw new AssemblyError(
          "unknown_event_type",
          `event type ${event.type} is not a producer event`,
          { eventId: event.id },
        );
    }
  }

  #createCli(event: StreamEvent): void {
    if (this.#cli !== undefined) {
      throw new AssemblyError("cli_exists", "cli.create was already applied", {
        eventId: event.id,
      });
    }

    const payload = readPayload(event.payload, event.id);
    const name = readName(payload, "name", event.id);
    const description = readOptionalString(payload, "description", event.id);

    if (description !== undefined && description.length === 0) {
      throw new AssemblyError(
        "invalid_payload",
        `event ${event.id}: "description" must not be empty`,
        { eventId: event.id },
      );
    }

    this.#cli = Object.freeze({
      name,
      ...(description === undefined ? {} : { description }),
    });
  }

  #createCommand(event: StreamEvent): void {
    if (this.#cli === undefined) {
      throw new AssemblyError(
        "cli_missing",
        "command.create is only valid after cli.create",
        { eventId: event.id },
      );
    }

    const payload = readPayload(event.payload, event.id);
    const commandId = readName(payload, "commandId", event.id);
    const spec = parseCommandSpec(payload.spec, event.id);
    const current = this.#commands.get(commandId);

    if (current !== undefined && current.status !== "committed") {
      throw new AssemblyError(
        "duplicate_command",
        `command "${commandId}" is already being assembled`,
        { eventId: event.id, commandId },
      );
    }

    if (current !== undefined) {
      this.#dependencies.reset(commandId);
    }

    this.#commands.set(
      commandId,
      createCommandState(commandId, spec, current?.revisions ?? 0),
    );
  }

  #createScript(event: StreamEvent): void {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);
    const scriptId = readString(payload, "scriptId", event.id);

    this.#assertMutable(command, event.id);

    if (command.scripts.has(scriptId)) {
      throw new AssemblyError(
        "duplicate_script",
        `script "${scriptId}" already exists in command "${command.id}"`,
        { eventId: event.id, commandId: command.id },
      );
    }

    const language = parseLanguage(payload.language, event.id);
    command.scripts.set(scriptId, {
      id: scriptId,
      language,
      chunks: [],
      sealed: false,
    });
  }

  #appendScript(event: StreamEvent): void {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);

    this.#assertMutable(command, event.id);

    const script = this.#script(command, readString(payload, "scriptId", event.id), event.id);
    const chunk = payload.chunk;

    if (typeof chunk !== "string") {
      throw new AssemblyError(
        "invalid_payload",
        `event ${event.id} requires a string "chunk"`,
        { eventId: event.id },
      );
    }

    if (script.sealed) {
      throw new AssemblyError(
        "script_sealed",
        `script "${script.id}" is already sealed`,
        { eventId: event.id, commandId: command.id },
      );
    }

    if (Buffer.byteLength(chunk, "utf8") > MAX_SCRIPT_CHUNK_BYTES) {
      throw new AssemblyError(
        "chunk_too_long",
        `event ${event.id}: chunk exceeds ${MAX_SCRIPT_CHUNK_BYTES} bytes`,
        { eventId: event.id, commandId: command.id },
      );
    }

    script.chunks.push(chunk);
  }

  #sealScript(event: StreamEvent): void {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);

    this.#assertMutable(command, event.id);

    const script = this.#script(command, readString(payload, "scriptId", event.id), event.id);
    const declared = readOptionalString(payload, "digest", event.id);

    if (declared !== undefined) {
      assertDigest(scriptDigest(script.chunks.join("")), declared, command.id);
    }

    sealScript(script, event.id);
  }

  #bindCommand(event: StreamEvent): void {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);

    this.#assertMutable(command, event.id);

    if (command.group) {
      throw new AssemblyError(
        "invalid_payload",
        `group command "${command.id}" does not have a handler`,
        { eventId: event.id, commandId: command.id },
      );
    }

    const handler = parseScriptRef(payload.handler, event.id);
    this.#requireSealed(command, handler, event.id);

    const validate =
      payload.validate === undefined ? undefined : parseScriptRef(payload.validate, event.id);

    if (validate !== undefined) {
      this.#requireSealed(command, validate, event.id);
    }

    command.handler = handler;
    command.validate = validate;
    command.status = "bound";
  }

  #declareDependency(event: StreamEvent): void {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);

    this.#assertMutable(command, event.id);

    const requires = readName(payload, "requires", event.id);
    this.#dependencies.declare(command.id, requires, event.id);
  }

  async #commitCommand(event: StreamEvent): Promise<void> {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);

    if (command.status === "committed" || command.status === "pending") {
      throw new AssemblyError(
        "command_committed",
        `command "${command.id}" is already committed; redefine it to create a revision`,
        { eventId: event.id, commandId: command.id },
      );
    }

    if (!command.group && command.handler === undefined) {
      throw new AssemblyError(
        "command_unbound",
        `command "${command.id}" has no bound handler`,
        { eventId: event.id, commandId: command.id },
      );
    }

    const digest = readOptionalString(payload, "digest", event.id);
    const signature = readSignature(payload.signature, event.id);

    // Ревизия проверяется и регистрируется до любых изменений состояния команды.
    const revision = await this.revisions.commit({
      metadata: {
        streamId: this.#streamId ?? "",
        protocolVersion: this.#protocolVersion ?? "",
        commandId: command.id,
        name: command.id,
      },
      spec: command.spec,
      scripts: sealedScripts(command),
      ...(command.handler === undefined ? {} : { handler: command.handler }),
      ...(command.validate === undefined ? {} : { validate: command.validate }),
      ...(digest === undefined ? {} : { digest }),
      ...(signature === undefined ? {} : { signature }),
    });

    command.revisions += 1;

    if (
      this.#dependencies.isSatisfied(
        command.id,
        (dependencyId) => this.#commands.get(dependencyId)?.status === "committed",
      )
    ) {
      this.#publish(command, revision.digest, event.id);
    } else {
      command.status = "pending";
      command.pendingRevision = revision.digest;
    }

    this.#settlePending();
  }

  #publish(command: CommandState, revision: string, replyTo: string | undefined): void {
    this.registry.register({
      commandId: command.id,
      name: command.id,
      revision,
      spec: command.spec,
      scripts: sealedScripts(command),
    });

    command.status = "committed";
    command.pendingRevision = undefined;

    this.#emit(
      "command.committed",
      { commandId: command.id, name: command.id, revision },
      replyTo,
    );
  }

  /** Коммитит ожидающие команды в порядке объявления, пока зависимости не закрыты. */
  #settlePending(): void {
    let changed = true;

    while (changed) {
      changed = false;

      for (const command of this.#commands.values()) {
        if (command.status !== "pending" || command.pendingRevision === undefined) {
          continue;
        }

        const ready = this.#dependencies.isSatisfied(
          command.id,
          (dependencyId) => this.#commands.get(dependencyId)?.status === "committed",
        );

        if (ready) {
          this.#publish(command, command.pendingRevision, undefined);
          changed = true;
        }
      }
    }
  }

  #command(commandId: string, eventId: string): CommandState {
    const command = this.#commands.get(commandId);

    if (command === undefined) {
      throw new AssemblyError(
        "unknown_target",
        `unknown command "${commandId}"`,
        { eventId, commandId },
      );
    }

    return command;
  }

  #script(command: CommandState, scriptId: string, eventId: string): ScriptState {
    const script = command.scripts.get(scriptId);

    if (script === undefined) {
      throw new AssemblyError(
        "unknown_target",
        `unknown script "${scriptId}" in command "${command.id}"`,
        { eventId, commandId: command.id },
      );
    }

    return script;
  }

  #requireSealed(command: CommandState, ref: ScriptRef, eventId: string): void {
    const script = this.#script(command, ref.scriptId, eventId);

    if (!script.sealed) {
      throw new AssemblyError(
        "script_unsealed",
        `script "${script.id}" must be sealed before binding`,
        { eventId, commandId: command.id },
      );
    }
  }

  /** Коммит и ожидание зависимостей запрещают менять определение. */
  #assertMutable(command: CommandState, eventId: string): void {
    if (command.status === "committed" || command.status === "pending") {
      throw new AssemblyError(
        "command_committed",
        `command "${command.id}" is already committed and cannot be changed`,
        { eventId, commandId: command.id },
      );
    }
  }

  #fail(error: AssemblyError): void {
    this.#failed = error;

    const details = Object.fromEntries(
      Object.entries(error.details).filter(([, value]) => value !== undefined),
    );

    this.#emit(
      "stream.error",
      {
        code: error.code,
        message: error.message,
        ...(Object.keys(details).length === 0 ? {} : { details }),
      },
      error.details.eventId,
    );
  }

  #emitSummary(): StreamResultEvent {
    const latest = this.registry.list();
    const revisions: SummaryRevision[] = [];

    for (const revision of latest) {
      for (const entry of this.registry.revisions(revision.name)) {
        revisions.push({ commandId: entry.commandId, revision: entry.revision });
      }
    }

    const pending: SummaryPending[] = this.commands
      .filter((command) => command.status === "pending")
      .map((command) => ({
        commandId: command.id,
        dependencies: [...this.#dependencies.dependenciesOf(command.id)],
      }));

    const summary = this.#emit("stream.summary", {
      streamId: this.#streamId ?? "",
      commands: latest.map(({ commandId, name, revision }) => ({
        commandId,
        name,
        revision,
      })),
      revisions,
      pending,
    });

    this.#summary = summary;
    return summary;
  }

  #emit(
    type: StreamResultType,
    payload: StreamResultPayload,
    replyTo?: string,
  ): StreamResultEvent {
    this.#resultSeq += 1;
    const event: StreamResultEvent = {
      seq: this.#resultSeq,
      type,
      id: `${type}-${this.#resultSeq}`,
      ...(replyTo === undefined ? {} : { replyTo }),
      payload,
    };

    this.#results.push(event);
    return event;
  }
}

function sealedScripts(command: CommandState): SealedScript[] {
  return [...command.scripts.values()]
    .filter((script) => script.sealed && script.source !== undefined)
    .map((script) => ({
      scriptId: script.id,
      language: script.language,
      source: script.source!,
    }));
}

/** Разбирает необязательные `{keyId, value}` из `command.commit`. */
function readSignature(
  value: unknown,
  eventId: string,
): RevisionSignature | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AssemblyError(
      "invalid_payload",
      `event ${eventId} requires a {keyId, value} signature`,
      { eventId },
    );
  }

  const record = value as Record<string, unknown>;

  return {
    keyId: readString(record, "keyId", eventId),
    value: readString(record, "value", eventId),
  };
}

function fromRevisionError(error: RevisionError, eventId: string): AssemblyError {
  return new AssemblyError(error.code, error.message, {
    eventId,
    ...(error.details.commandId === undefined
      ? {}
      : { commandId: error.details.commandId }),
    ...(error.details.expected === undefined ? {} : { expected: error.details.expected }),
  });
}

function fromProtocolError(error: ProtocolError): AssemblyError {
  return new AssemblyError(error.code, error.message, {
    ...(error.eventId === undefined ? {} : { eventId: error.eventId }),
    ...(error.expectedSeq === undefined ? {} : { expected: error.expectedSeq }),
    ...(error.position === undefined ? {} : { position: error.position }),
  });
}
