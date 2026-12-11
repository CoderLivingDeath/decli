import { describe, expect, test } from "bun:test";
import { renderTopLevel } from "../../packages/core/src/runtime/help";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  Assembler,
  type AssemblyAcceptance,
  type AssemblyError,
  type CommittedPayload,
  type SummaryPayload,
} from "../../packages/streaming/src";

const SCRIPT = 'export function run(): number {\n  return 0;\n}\n';

function helloEvent(capabilities: readonly string[] = []): StreamEvent {
  return {
    seq: 1,
    type: "stream.hello",
    id: "hello-1",
    payload: {
      streamId: "stream-1",
      protocolVersion: "1.0.0",
      capabilities,
    },
  };
}

class Harness {
  readonly assembler: Assembler;
  #seq = 1;

  constructor() {
    this.assembler = new Assembler();
    const result = this.assembler.accept(helloEvent());

    if (result.status !== "hello") {
      throw new Error(`expected hello, got ${result.status}`);
    }
  }

  send(type: string, payload?: unknown, id?: string): AssemblyAcceptance {
    this.#seq += 1;
    const event: StreamEvent = {
      seq: this.#seq,
      type,
      id: id ?? `${type}-${this.#seq}`,
    };

    if (payload !== undefined) {
      event.payload = payload;
    }

    return this.assembler.accept(event);
  }
}

function applied(result: AssemblyAcceptance): StreamEvent {
  if (result.status !== "applied") {
    throw new Error(`expected applied, got ${result.status}: ${JSON.stringify(result)}`);
  }

  return result.event;
}

function rejected(result: AssemblyAcceptance): AssemblyError {
  if (result.status !== "rejected") {
    throw new Error(`expected rejected, got ${result.status}`);
  }

  return result.error;
}

function declareCli(harness: Harness, name = "demo"): void {
  applied(harness.send("cli.create", { name, description: "Demo CLI" }));
}

interface AssembleOptions {
  description?: string;
  source?: string;
  requires?: readonly string[];
}

/** Собирает листовую команду целиком, включая commit. */
function assemble(harness: Harness, commandId: string, options: AssembleOptions = {}): void {
  applied(
    harness.send("command.create", {
      commandId,
      spec: { description: options.description ?? `Command ${commandId}` },
    }),
  );
  sealAndCommit(harness, commandId, options);
}

/** Завершает уже созданную команду: скрипт, bind, зависимости и commit. */
function sealAndCommit(
  harness: Harness,
  commandId: string,
  options: AssembleOptions = {},
): void {
  applied(
    harness.send("script.create", {
      commandId,
      scriptId: "main",
      language: "ts",
    }),
  );
  applied(
    harness.send("script.append", {
      commandId,
      scriptId: "main",
      chunk: options.source ?? SCRIPT,
    }),
  );
  applied(harness.send("script.seal", { commandId, scriptId: "main" }));
  applied(
    harness.send("command.bind", {
      commandId,
      handler: { scriptId: "main", export: "run" },
    }),
  );

  for (const requires of options.requires ?? []) {
    applied(harness.send("dependency.declare", { commandId, requires }));
  }

  applied(harness.send("command.commit", { commandId }));
}

function committed(assembler: Assembler): CommittedPayload[] {
  return assembler.results
    .filter((event) => event.type === "command.committed")
    .map((event) => event.payload as CommittedPayload);
}

function summaryPayload(assembler: Assembler): SummaryPayload {
  const summary = assembler.results.at(-1);

  if (summary?.type !== "stream.summary") {
    throw new Error("expected the last result to be stream.summary");
  }

  return summary.payload as SummaryPayload;
}

describe("incremental lifecycle", () => {
  test("a command is registered only after command.commit", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );
    applied(harness.send("script.seal", { commandId: "status", scriptId: "main" }));
    applied(
      harness.send("command.bind", {
        commandId: "status",
        handler: { scriptId: "main", export: "run" },
      }),
    );

    expect(assembler.registry.has("status")).toBe(false);
    expect(assembler.registry.resolve("status")).toBeUndefined();
    expect(assembler.toCliConfig().commands.status).toBeUndefined();
    expect(renderTopLevel(assembler.toCliConfig())).not.toContain("status");

    applied(harness.send("command.commit", { commandId: "status" }));

    expect(assembler.registry.has("status")).toBe(true);
    expect(assembler.registry.resolve("status")?.revision).toBe("status@1");

    const revision = assembler.registry.resolve("status")!;
    expect(revision.spec.handler).toBeUndefined();
    expect(revision.scripts).toEqual([
      { scriptId: "main", language: "ts", source: SCRIPT },
    ]);

    const config = assembler.toCliConfig();
    expect(config.name).toBe("demo");
    expect(config.commands.status?.description).toBe("Show status");
    expect(renderTopLevel(config)).toContain("status");

    expect(committed(assembler)).toEqual([
      { commandId: "status", name: "status", revision: "status@1" },
    ]);
    expect(assembler.results[0]?.type).toBe("stream.ready");
    expect(assembler.results[0]?.seq).toBe(1);
  });

  test("assembly before the handshake is rejected and registers nothing", () => {
    const assembler = new Assembler();
    const error = rejected(
      assembler.accept({
        seq: 1,
        type: "cli.create",
        id: "cli-1",
        payload: { name: "demo" },
      }),
    );

    expect(error.code).toBe("handshake_missing");
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.results.at(-1)?.type).toBe("stream.error");

    const finish = assembler.finish();
    expect(finish.status).toBe("rejected");
    expect(finish.summary.type).toBe("stream.summary");
    expect(summaryPayload(assembler).commands).toEqual([]);
    expect(assembler.exitCode).toBe(2);
  });

  test("an unknown target is rejected without changing the command", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );

    const error = rejected(
      harness.send("script.append", {
        commandId: "status",
        scriptId: "ghost",
        chunk: "x",
      }),
    );

    expect(error.code).toBe("unknown_target");
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.commands[0]?.scripts.size).toBe(0);
  });

  test("result events carry one increasing sequence", () => {
    const harness = new Harness();
    declareCli(harness);
    assemble(harness, "status");

    const finish = harness.assembler.finish();
    expect(finish.status).toBe("ok");
    expect(finish.summary.seq).toBe(harness.assembler.results.length);
    expect(harness.assembler.results.at(-1)?.type).toBe("stream.summary");
    expect(harness.assembler.exitCode).toBe(0);

    const summary = summaryPayload(harness.assembler);
    expect(summary.commands).toEqual([
      { commandId: "status", name: "status", revision: "status@1" },
    ]);
    expect(summary.revisions).toEqual([{ commandId: "status", revision: "status@1" }]);
    expect(summary.pending).toEqual([]);
  });
});

describe("sealing", () => {
  test("appending to a sealed script is rejected", () => {
    const harness = new Harness();

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(harness.send("script.seal", { commandId: "status", scriptId: "main" }));

    const error = rejected(
      harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: "late",
      }),
    );

    expect(error.code).toBe("script_sealed");
  });

  test("binding an unsealed script is rejected and no handler is registered", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );

    const error = rejected(
      harness.send("command.bind", {
        commandId: "status",
        handler: { scriptId: "main", export: "run" },
      }),
    );

    expect(error.code).toBe("script_unsealed");
    expect(assembler.commands[0]?.handler).toBeUndefined();
    expect(assembler.registry.resolve("status")).toBeUndefined();
  });

  test("an unsealed script never reaches the registry", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );

    const error = rejected(harness.send("command.commit", { commandId: "status" }));

    expect(error.code).toBe("command_unbound");
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.toCliConfig().commands).toEqual({});
    expect(committed(assembler)).toEqual([]);
  });
});

describe("dependency ordering", () => {
  test("a command waits for its dependency and commits right after it", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    assemble(harness, "deploy", { requires: ["base"] });

    expect(assembler.registry.has("deploy")).toBe(false);
    expect(assembler.commands.find((command) => command.id === "deploy")?.status).toBe(
      "pending",
    );
    expect(committed(assembler)).toEqual([]);

    assemble(harness, "base");

    expect(assembler.registry.has("base")).toBe(true);
    expect(assembler.registry.has("deploy")).toBe(true);
    expect(assembler.registry.list().map((revision) => revision.name)).toEqual([
      "base",
      "deploy",
    ]);
    expect(committed(assembler).map((payload) => payload.commandId)).toEqual([
      "base",
      "deploy",
    ]);
  });

  test("a failed dependency never lets its dependant commit", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    assemble(harness, "deploy", { requires: ["base"] });
    applied(
      harness.send("command.create", {
        commandId: "base",
        spec: { description: "Base command" },
      }),
    );

    const error = rejected(harness.send("command.commit", { commandId: "base" }));

    expect(error.code).toBe("command_unbound");
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.registry.has("deploy")).toBe(false);

    const finish = assembler.finish();
    expect(finish.status).toBe("rejected");
    expect(summaryPayload(assembler).pending).toEqual([
      { commandId: "deploy", dependencies: ["base"] },
    ]);
    expect(assembler.registry.has("deploy")).toBe(false);
  });

  test("unresolved dependencies fail at the end of the stream", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    assemble(harness, "deploy", { requires: ["base"] });

    const finish = assembler.finish();

    expect(finish.status).toBe("rejected");
    expect(finish.error?.code).toBe("dependency_unresolved");
    expect(finish.error?.details.commandId).toBe("deploy");
    expect(summaryPayload(assembler).pending).toEqual([
      { commandId: "deploy", dependencies: ["base"] },
    ]);
    expect(assembler.exitCode).toBe(2);
  });

  test("self-edges and cycles are rejected", () => {
    const self = new Harness();
    declareCli(self);
    applied(
      self.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    expect(
      rejected(self.send("dependency.declare", { commandId: "status", requires: "status" }))
        .code,
    ).toBe("dependency_cycle");

    const cycle = new Harness();
    declareCli(cycle);
    applied(
      cycle.send("command.create", {
        commandId: "a",
        spec: { description: "Command A" },
      }),
    );
    applied(
      cycle.send("command.create", {
        commandId: "b",
        spec: { description: "Command B" },
      }),
    );
    applied(cycle.send("dependency.declare", { commandId: "a", requires: "b" }));
    expect(
      rejected(cycle.send("dependency.declare", { commandId: "b", requires: "a" })).code,
    ).toBe("dependency_cycle");
  });
});

describe("duplicate identifiers and revisions", () => {
  test("a duplicate command without a new revision is rejected", () => {
    const harness = new Harness();

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );

    const error = rejected(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status again" },
      }),
    );

    expect(error.code).toBe("duplicate_command");
  });

  test("a committed command can be redefined as a new revision", () => {
    const harness = new Harness();
    const { assembler } = harness;

    declareCli(harness);
    assemble(harness, "status");
    const first = assembler.registry.resolve("status")!;

    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status again" },
      }),
    );

    // Пока новая ревизия не закоммичена, действует прежняя.
    expect(assembler.registry.resolve("status")?.revision).toBe(first.revision);

    sealAndCommit(harness, "status", { description: "Show status again" });

    expect(assembler.registry.revisions("status").map((revision) => revision.revision)).toEqual([
      "status@1",
      "status@2",
    ]);
    expect(assembler.registry.resolve("status")?.revision).toBe("status@2");
    expect(assembler.registry.resolve("status")?.spec.description).toBe("Show status again");
  });

  test("a duplicate script id is rejected", () => {
    const harness = new Harness();

    declareCli(harness);
    applied(
      harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );

    const error = rejected(
      harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "js",
      }),
    );

    expect(error.code).toBe("duplicate_script");
  });

  test("cli.create is applied at most once and requires the handshake", () => {
    const harness = new Harness();
    declareCli(harness);
    expect(rejected(harness.send("cli.create", { name: "again" })).code).toBe("cli_exists");

    const missing = new Assembler();
    const hello = missing.accept(helloEvent());
    expect(hello.status).toBe("hello");
    expect(
      rejected(
        missing.accept({
          seq: 2,
          type: "command.create",
          id: "command-1",
          payload: { commandId: "status", spec: { description: "Show status" } },
        }),
      ).code,
    ).toBe("cli_missing");
  });
});

describe("replay protection", () => {
  test("an identical replay produces a warning and changes nothing", () => {
    const harness = new Harness();
    const { assembler } = harness;
    const event: StreamEvent = {
      seq: 2,
      type: "cli.create",
      id: "cli-1",
      payload: { name: "demo" },
    };

    expect(assembler.accept(event).status).toBe("applied");
    const replay = assembler.accept(event);

    expect(replay.status).toBe("duplicate");
    if (replay.status !== "duplicate") {
      throw new Error("expected duplicate");
    }
    expect(replay.warning.code).toBe("event_duplicate");
    expect(replay.results.at(-1)?.type).toBe("stream.warning");

    applied(
      assembler.accept({
        seq: 3,
        type: "command.create",
        id: "command-1",
        payload: { commandId: "status", spec: { description: "Show status" } },
      }),
    );
    expect(assembler.cli?.name).toBe("demo");
  });

  test("an applied id with different content is a conflict", () => {
    const harness = new Harness();
    const { assembler } = harness;

    applied(
      assembler.accept({
        seq: 2,
        type: "cli.create",
        id: "cli-1",
        payload: { name: "demo" },
      }),
    );

    const error = rejected(
      assembler.accept({
        seq: 3,
        type: "cli.create",
        id: "cli-1",
        payload: { name: "other" },
      }),
    );

    expect(error.code).toBe("event_id_conflict");
    expect(assembler.cli?.name).toBe("demo");
  });
});
