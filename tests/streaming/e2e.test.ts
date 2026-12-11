import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  Assembler,
  type AssemblerOptions,
  type AssemblyAcceptance,
  type SummaryPayload,
} from "../../packages/streaming/src";
import {
  StdioTransport,
  handleStreamRequest,
} from "../../packages/transports/src";

const NDJSON = "application/x-ndjson";
const SCRIPT = "export function run(): number {\n  return 0;\n}\n";

/** Публичная часть фиксированного Ed25519-ключа, которым подписан signed.jsonl. */
const RELEASE_PUBLIC_KEY = new Uint8Array(
  Buffer.from("/gLRF/bKxPTa+fd6Fx0AYDbLx02F0/p1UURzUraPuIc=", "base64"),
);

class MemoryWritable extends Writable {
  readonly chunks: string[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(chunk.toString());
    callback();
  }

  text(): string {
    return this.chunks.join("");
  }
}

function fixtureText(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../fixtures/streaming/${name}`, import.meta.url)),
    "utf8",
  );
}

function fixture(name: string): StreamEvent[] {
  return fixtureText(name)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);
}

function encode(events: readonly StreamEvent[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

function decode(text: string): StreamEvent[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);
}

interface LiveStdio {
  readonly assembler: Assembler;
  readonly input: PassThrough;
  readonly output: MemoryWritable;
  readonly finished: Promise<void>;
  write(events: readonly StreamEvent[]): void;
  end(): Promise<StreamEvent[]>;
}

/**
 * Настоящий stdio-транспорт поверх PassThrough: события можно подавать порциями,
 * не дожидаясь EOF, и проверять состояние ассемблера между порциями.
 */
function openStdio(
  options: AssemblerOptions = {},
  onAcceptance?: (acceptance: AssemblyAcceptance) => void,
): LiveStdio {
  const assembler = new Assembler(options);
  const input = new PassThrough();
  const output = new MemoryWritable();
  const transport = new StdioTransport({
    input,
    output,
    diagnostics: new MemoryWritable(),
  });

  const finished = transport.read(async (value, line) => {
    const acceptance = await assembler.accept(value, { position: line });

    for (const result of acceptance.results) {
      await transport.write(result);
    }

    onAcceptance?.(acceptance);
  });

  return {
    assembler,
    input,
    output,
    finished,
    write(events) {
      input.write(`${encode(events)}\n`);
    },
    async end() {
      input.end();
      await finished;

      for (const result of assembler.finish().results) {
        await transport.write(result);
      }

      return decode(output.text());
    },
  };
}

async function runStdio(
  events: readonly StreamEvent[],
  options: AssemblerOptions = {},
): Promise<{ assembler: Assembler; events: StreamEvent[] }> {
  const stdio = openStdio(options);
  stdio.write(events);

  return { assembler: stdio.assembler, events: await stdio.end() };
}

function handlers(assembler: Assembler) {
  return {
    async onEvent(
      value: unknown,
      line: number,
      session: { write(event: StreamEvent): Promise<void> },
    ): Promise<void> {
      for (const result of (await assembler.accept(value, { position: line })).results) {
        await session.write(result);
      }
    },
    async onEnd(session: { write(event: StreamEvent): Promise<void> }): Promise<void> {
      for (const result of assembler.finish().results) {
        await session.write(result);
      }
    },
  };
}

/** HTTP-транспорт через реальный loopback-сервер на порту 0. */
async function runHttp(
  events: readonly StreamEvent[],
  options: AssemblerOptions = {},
): Promise<{ assembler: Assembler; events: StreamEvent[]; status: number }> {
  const assembler = new Assembler(options);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => handleStreamRequest(request, handlers(assembler)),
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/v1/streams`, {
      method: "POST",
      headers: { "content-type": NDJSON },
      body: encode(events),
    });

    return {
      assembler,
      events: decode(await response.text()),
      status: response.status,
    };
  } finally {
    await server.stop(true);
  }
}

function summary(events: readonly StreamEvent[]): SummaryPayload {
  const last = events.at(-1);
  expect(last?.type).toBe("stream.summary");

  return last?.payload as SummaryPayload;
}

function errorCode(events: readonly StreamEvent[]): string | undefined {
  const error = events.find((event) => event.type === "stream.error");

  return (error?.payload as { code?: string } | undefined)?.code;
}

function committedIds(events: readonly StreamEvent[]): string[] {
  return events
    .filter((event) => event.type === "command.committed")
    .map((event) => (event.payload as { commandId: string }).commandId);
}

function requireKey(publicKey: Uint8Array): AssemblerOptions {
  return { signaturePolicy: "require", trustedKeys: { release: publicKey } };
}

describe("stage 04 criteria", () => {
  test("criterion 1: the first command is available while the second is still streaming", async () => {
    const events = fixture("two-commands.jsonl");
    const firstCommit = events.findIndex((event) => event.type === "command.commit");
    // Обрываем поток перед seal второй команды: её commit ещё не отправлен.
    const secondSeal = events.findIndex(
      (event, index) => index > firstCommit && event.type === "script.seal",
    );

    expect(firstCommit).toBeGreaterThan(0);
    expect(secondSeal).toBeGreaterThan(firstCommit);

    let available!: () => void;
    const firstCommitted = new Promise<void>((resolve) => {
      available = resolve;
    });
    const stdio = openStdio({}, (acceptance) => {
      if (acceptance.status !== "applied" || acceptance.event.type !== "script.append") {
        return;
      }

      // Вторая команда дошла до script.append, но ещё не запечатана.
      const payload = acceptance.event.payload as { commandId?: string } | undefined;

      if (payload?.commandId === "second") {
        available();
      }
    });

    stdio.write(events.slice(0, secondSeal));
    await firstCommitted;

    expect(stdio.assembler.registry.has("first")).toBe(true);
    expect(stdio.assembler.registry.has("second")).toBe(false);
    expect(stdio.assembler.toCliConfig().commands.first).toBeDefined();
    expect(stdio.assembler.toCliConfig().commands.second).toBeUndefined();

    const second = stdio.assembler.commands.find((command) => command.id === "second");
    expect(second?.status).toBe("created");
    expect(second?.scripts.get("main")?.sealed).toBe(false);

    stdio.write(events.slice(secondSeal));
    const results = await stdio.end();

    expect(stdio.assembler.registry.has("second")).toBe(true);
    expect(committedIds(results)).toEqual(["first", "second"]);
    expect(summary(results).commands.map((command) => command.commandId)).toEqual([
      "first",
      "second",
    ]);
  });

  test("criterion 2: script.append without script.seal never executes", async () => {
    const { assembler, events } = await runStdio(fixture("unsealed-script.jsonl"));

    expect(errorCode(events)).toBe("script_unsealed");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.toCliConfig().commands).toEqual({});
    expect(assembler.commands[0]?.scripts.get("main")?.sealed).toBe(false);
    expect(summary(events).commands).toEqual([]);
  });

  test("criterion 3: a revision with a wrong digest is rejected before registration", async () => {
    const { assembler, events } = await runStdio(fixture("bad-digest.jsonl"));

    expect(errorCode(events)).toBe("revision_digest_mismatch");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.revisions.revisions("status")).toEqual([]);
    expect(summary(events).commands).toEqual([]);
    expect(assembler.exitCode).toBe(2);
  });

  test("criterion 4: stdio and HTTP yield the same commands and revisions", async () => {
    const events = fixture("two-commands.jsonl");
    const stdio = await runStdio(events);
    const http = await runHttp(events);

    expect(http.status).toBe(200);
    expect(http.events).toEqual(stdio.events);

    const overStdio = summary(stdio.events);
    const overHttp = summary(http.events);

    expect(overHttp).toEqual(overStdio);
    expect(overHttp.commands.map((command) => command.commandId)).toEqual([
      "first",
      "second",
    ]);
    expect(overHttp.revisions).toEqual(overStdio.revisions);
    expect(overHttp.revisions.map((revision) => revision.commandId)).toEqual([
      "first",
      "second",
    ]);
    expect(overHttp.commands.every((command) => command.revision.startsWith("sha256:"))).toBe(
      true,
    );
    expect(http.assembler.registry.revisions("first")).toHaveLength(1);
    expect(http.assembler.registry.revisions("second")).toHaveLength(1);
  });

  test("criterion 5: an incompatible major is rejected before assembly, a compatible minor is accepted", async () => {
    for (const [name, version] of [
      ["hello-1.0.jsonl", "1.0.0"],
      ["hello-1.4.jsonl", "1.4.0"],
    ] as const) {
      const { assembler, events } = await runStdio(fixture(name));

      expect(errorCode(events)).toBeUndefined();
      expect(events.some((event) => event.type === "stream.ready")).toBe(true);
      expect(assembler.session.hello?.payload.protocolVersion).toBe(version);
      expect(assembler.cli?.name).toBe("demo");
    }

    for (const [name, code] of [
      ["hello-2.0.jsonl", "protocol_version_mismatch"],
      ["hello-missing.jsonl", "handshake_missing"],
    ] as const) {
      const { assembler, events } = await runStdio(fixture(name));

      expect(errorCode(events)).toBe(code);
      expect(assembler.cli).toBeUndefined();
      expect(assembler.registry.list()).toEqual([]);
      expect(events.some((event) => event.type === "stream.ready")).toBe(false);
      expect(summary(events).commands).toEqual([]);
    }
  });

  test("criterion 6: an unknown event type without a capability is rejected", async () => {
    const { assembler, events } = await runStdio(fixture("unknown-type.jsonl"));

    expect(errorCode(events)).toBe("unknown_event_type");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(summary(events).commands).toEqual([]);
  });

  test("criterion 7: a running command stays pinned to one revision", async () => {
    const events = fixture("revision-pin.jsonl");
    const secondDefinition = events.findIndex(
      (event) =>
        event.type === "command.create" &&
        (event.payload as { spec: { description: string } }).spec.description ===
          "Show status again",
    );

    expect(secondDefinition).toBeGreaterThan(0);

    let firstCommitted!: () => void;
    const committed = new Promise<void>((resolve) => {
      firstCommitted = resolve;
    });
    const stdio = openStdio({}, (acceptance) => {
      if (acceptance.status === "applied" && acceptance.event.type === "command.commit") {
        firstCommitted();
      }
    });

    stdio.write(events.slice(0, secondDefinition));
    await committed;

    // Снимок ревизии на старте «исполнения».
    const pinned = await stdio.assembler.pinRevision("status");
    expect(pinned.spec.description).toBe("Show status");
    expect(pinned.scripts[0]!.source).toBe(SCRIPT);

    // Пока команда «выполняется», приходит и коммитится новая ревизия.
    stdio.write(events.slice(secondDefinition));
    const results = await stdio.end();

    const latest = stdio.assembler.resolveRevision("status");
    expect(latest).toBeDefined();
    expect(latest!.digest).not.toBe(pinned.digest);
    expect(latest!.spec.description).toBe("Show status again");
    expect(stdio.assembler.registry.revisions("status")[0]!.revision).toBe(pinned.digest);
    expect(pinned.spec.description).toBe("Show status");
    expect((await stdio.assembler.pinRevision("status", pinned.digest)).digest).toBe(
      pinned.digest,
    );

    expect(stdio.assembler.registry.revisions("status")).toHaveLength(2);
    expect(summary(results).revisions).toHaveLength(2);
    expect(summary(results).commands[0]?.revision).toBe(latest!.digest);
  });
});

describe("dependency fixtures", () => {
  test("a dependant stays pending until its dependency commits", async () => {
    const events = fixture("dependency-pending.jsonl");
    const deployCommit = events.findIndex(
      (event) =>
        event.type === "command.commit" &&
        (event.payload as { commandId?: string }).commandId === "deploy",
    );

    expect(deployCommit).toBeGreaterThan(0);

    let pendingSeen!: () => void;
    const pending = new Promise<void>((resolve) => {
      pendingSeen = resolve;
    });
    const stdio = openStdio({}, (acceptance) => {
      if (
        acceptance.status === "applied" &&
        acceptance.event.type === "command.commit" &&
        (acceptance.event.payload as { commandId?: string }).commandId === "deploy"
      ) {
        pendingSeen();
      }
    });

    stdio.write(events.slice(0, deployCommit + 1));
    await pending;

    expect(stdio.assembler.registry.has("deploy")).toBe(false);
    expect(
      stdio.assembler.commands.find((command) => command.id === "deploy")?.status,
    ).toBe("pending");

    stdio.write(events.slice(deployCommit + 1));
    const results = await stdio.end();

    expect(errorCode(results)).toBeUndefined();
    expect(committedIds(results)).toEqual(["base", "deploy"]);
    expect(stdio.assembler.registry.has("deploy")).toBe(true);
    expect(summary(results).pending).toEqual([]);
  });

  test("a dependency cycle is rejected", async () => {
    const { assembler, events } = await runStdio(fixture("dependency-cycle.jsonl"));

    expect(errorCode(events)).toBe("dependency_cycle");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.commands.every((command) => command.status !== "committed")).toBe(
      true,
    );
  });

  test("an unresolved dependency fails at the end of the stream", async () => {
    const { assembler, events } = await runStdio(fixture("dependency-unresolved.jsonl"));

    expect(errorCode(events)).toBe("dependency_unresolved");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(summary(events).pending).toEqual([
      { commandId: "deploy", dependencies: ["base"] },
    ]);
    expect(assembler.exitCode).toBe(2);
  });

  test("conflicting dependency declarations are rejected", async () => {
    const { assembler, events } = await runStdio(fixture("dependency-conflict.jsonl"));

    expect(errorCode(events)).toBe("dependency_conflict");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(
      assembler.commands.find((command) => command.id === "deploy")?.status,
    ).toBe("created");
  });

  test("a dependency with a bad digest leaves the dependant unregistered", async () => {
    const { assembler, events } = await runStdio(
      fixture("bad-dependency-digest.jsonl"),
    );

    expect(errorCode(events)).toBe("revision_digest_mismatch");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.has("base")).toBe(false);
    expect(assembler.registry.has("deploy")).toBe(false);
    expect(assembler.revisions.revisions("base")).toEqual([]);
    expect(summary(events).pending).toEqual([
      { commandId: "deploy", dependencies: ["base"] },
    ]);

    await expect(assembler.materializeRevision("deploy")).rejects.toMatchObject({
      code: "revision_unknown",
    });
  });
});

describe("signature fixtures", () => {
  test("a signed revision commits and verifies under the require policy", async () => {
    const options = requireKey(RELEASE_PUBLIC_KEY);
    const { assembler, events } = await runStdio(fixture("signed.jsonl"), options);

    expect(errorCode(events)).toBeUndefined();
    expect(committedIds(events)).toEqual(["status"]);
    expect(assembler.registry.has("status")).toBe(true);

    const pinned = await assembler.pinRevision("status");
    expect(pinned.signature?.keyId).toBe("release");
    expect(summary(events).commands.map((command) => command.commandId)).toEqual(["status"]);
  });

  test("an unsigned revision is rejected under the require policy", async () => {
    const options = requireKey(RELEASE_PUBLIC_KEY);
    const { assembler, events } = await runStdio(fixture("unsigned.jsonl"), options);

    expect(errorCode(events)).toBe("revision_signature_required");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(summary(events).commands).toEqual([]);
  });

  test("a bad signature is rejected under the require policy", async () => {
    const options = requireKey(RELEASE_PUBLIC_KEY);
    const { assembler, events } = await runStdio(fixture("bad-signature.jsonl"), options);

    expect(errorCode(events)).toBe("revision_signature_invalid");
    expect(committedIds(events)).toEqual([]);
    expect(assembler.registry.list()).toEqual([]);
    expect(summary(events).commands).toEqual([]);
  });
});