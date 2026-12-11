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
import { CommandRegistry } from "./registry";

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

export interface AssemblerOptions extends StreamSessionOptions {}

/**
 * Собирает приложение из событий потока и наполняет реестр только по commit.
 * Транспорт сюда не входит: события приходят готовыми объектами конверта.
 */
export class Assembler {
  readonly session: StreamSession;
  readonly registry = new CommandRegistry();

  readonly #dependencies = new DependencyGraph();
  readonly #commands = new Map<string, CommandState>();
  readonly #results: StreamResultEvent[] = [];
  #cli: CliDefinition | undefined;
  #streamId: string | undefined;
  #resultSeq = 0;
  #failed: AssemblyError | undefined;
  #summary: StreamResultEvent | undefined;

  constructor(options: AssemblerOptions = {}) {
    this.session = new StreamSession(options);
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

  /** Конфиг Core для help и dispatch; команды появляются только после commit. */
  toCliConfig(): CliConfig {
    if (this.#cli === undefined) {
      throw new AssemblyError("cli_missing", "stream does not declare a CLI yet");
    }

    return this.registry.toCliConfig(this.#cli);
  }

  /** Принимает одно событие; при отказе состояние не меняется. */
  accept(input: unknown, options: { position?: number } = {}): AssemblyAcceptance {
    if (this.#failed !== undefined) {
      return { status: "rejected", error: this.#failed, results: [] };
    }

    const start = this.#results.length;
    const acceptance = this.session.accept(input, options);

    switch (acceptance.status) {
      case "hello": {
        this.#streamId = acceptance.event.payload.streamId;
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
          this.#apply(acceptance.event);
        } catch (error) {
          const assemblyError =
            error instanceof AssemblyError
              ? error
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

  #apply(event: StreamEvent): void {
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
        this.#commitCommand(event);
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

    script.chunks.push(chunk);
  }

  #sealScript(event: StreamEvent): void {
    const payload = readPayload(event.payload, event.id);
    const command = this.#command(readString(payload, "commandId", event.id), event.id);

    this.#assertMutable(command, event.id);

    const script = this.#script(command, readString(payload, "scriptId", event.id), event.id);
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

  #commitCommand(event: StreamEvent): void {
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

    command.revisions += 1;
    const revision = `${command.id}@${command.revisions}`;

    if (
      this.#dependencies.isSatisfied(
        command.id,
        (dependencyId) => this.#commands.get(dependencyId)?.status === "committed",
      )
    ) {
      this.#publish(command, revision, event.id);
    } else {
      command.status = "pending";
      command.pendingRevision = revision;
    }

    this.#settlePending();
  }

  #publish(command: CommandState, revision: string, replyTo: string | undefined): void {
    const scripts = [...command.scripts.values()]
      .filter((script) => script.sealed && script.source !== undefined)
      .map((script) => ({
        scriptId: script.id,
        language: script.language,
        source: script.source!,
      }));

    this.registry.register({
      commandId: command.id,
      name: command.id,
      revision,
      spec: command.spec,
      scripts,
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

// shortcut: digest и signature из commit/seal не проверяются до задачи 04.5
function fromProtocolError(error: ProtocolError): AssemblyError {
  return new AssemblyError(error.code, error.message, {
    ...(error.eventId === undefined ? {} : { eventId: error.eventId }),
    ...(error.expectedSeq === undefined ? {} : { expected: error.expectedSeq }),
    ...(error.position === undefined ? {} : { position: error.position }),
  });
}
