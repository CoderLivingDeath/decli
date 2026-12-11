import { describe, expect, test } from "bun:test";
import { renderTopLevel } from "../../packages/core/src/runtime/help";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  Assembler,
  revisionDigest,
  scriptDigest,
  type AssemblerOptions,
  type AssemblyAcceptance,
  type AssemblyError,
  type CommittedPayload,
  type RevisionSignature,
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
  readonly #hello: Promise<AssemblyAcceptance>;
  #seq = 1;

  constructor(options: AssemblerOptions = {}) {
    this.assembler = new Assembler(options);
    this.#hello = this.assembler.accept(helloEvent());
  }

  async send(type: string, payload?: unknown, id?: string): Promise<AssemblyAcceptance> {
    const hello = await this.#hello;

    if (hello.status !== "hello") {
      throw new Error(`expected hello, got ${hello.status}`);
    }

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

async function declareCli(harness: Harness, name = "demo"): Promise<void> {
  applied(await harness.send("cli.create", { name, description: "Demo CLI" }));
}

interface AssembleOptions {
  description?: string;
  source?: string;
  requires?: readonly string[];
}

/** Собирает листовую команду целиком, включая commit. */
async function assemble(
  harness: Harness,
  commandId: string,
  options: AssembleOptions = {},
): Promise<void> {
  applied(
    await harness.send("command.create", {
      commandId,
      spec: { description: options.description ?? `Command ${commandId}` },
    }),
  );
  await sealAndCommit(harness, commandId, options);
}

/** Готовит команду к commit: скрипт, bind и зависимости. */
async function defineCommand(
  harness: Harness,
  commandId: string,
  options: AssembleOptions = {},
): Promise<void> {
  applied(
    await harness.send("script.create", {
      commandId,
      scriptId: "main",
      language: "ts",
    }),
  );
  applied(
    await harness.send("script.append", {
      commandId,
      scriptId: "main",
      chunk: options.source ?? SCRIPT,
    }),
  );
  applied(await harness.send("script.seal", { commandId, scriptId: "main" }));
  applied(
    await harness.send("command.bind", {
      commandId,
      handler: { scriptId: "main", export: "run" },
    }),
  );

  for (const requires of options.requires ?? []) {
    applied(await harness.send("dependency.declare", { commandId, requires }));
  }
}

/** Завершает уже созданную команду: скрипт, bind, зависимости и commit. */
async function sealAndCommit(
  harness: Harness,
  commandId: string,
  options: AssembleOptions = {},
): Promise<void> {
  await defineCommand(harness, commandId, options);
  applied(await harness.send("command.commit", { commandId }));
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
  test("a command is registered only after command.commit", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );
    applied(await harness.send("script.seal", { commandId: "status", scriptId: "main" }));
    applied(
      await harness.send("command.bind", {
        commandId: "status",
        handler: { scriptId: "main", export: "run" },
      }),
    );

    expect(assembler.registry.has("status")).toBe(false);
    expect(assembler.registry.resolve("status")).toBeUndefined();
    expect(assembler.toCliConfig().commands.status).toBeUndefined();
    expect(renderTopLevel(assembler.toCliConfig())).not.toContain("status");

    applied(await harness.send("command.commit", { commandId: "status" }));

    expect(assembler.registry.has("status")).toBe(true);

    const revision = assembler.registry.resolve("status")!;
    expect(revision.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(revision.spec.handler).toBeUndefined();
    expect(revision.scripts).toEqual([
      { scriptId: "main", language: "ts", source: SCRIPT },
    ]);

    const config = assembler.toCliConfig();
    expect(config.name).toBe("demo");
    expect(config.commands.status?.description).toBe("Show status");
    expect(renderTopLevel(config)).toContain("status");

    expect(committed(assembler)).toEqual([
      { commandId: "status", name: "status", revision: revision.revision },
    ]);
    expect(assembler.results[0]?.type).toBe("stream.ready");
    expect(assembler.results[0]?.seq).toBe(1);
  });

  test("assembly before the handshake is rejected and registers nothing", async () => {
    const assembler = new Assembler();
    const error = rejected(
      await assembler.accept({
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

  test("an unknown target is rejected without changing the command", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );

    const error = rejected(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "ghost",
        chunk: "x",
      }),
    );

    expect(error.code).toBe("unknown_target");
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.commands[0]?.scripts.size).toBe(0);
  });

  test("result events carry one increasing sequence", async () => {
    const harness = new Harness();
    await declareCli(harness);
    await assemble(harness, "status");

    const finish = harness.assembler.finish();
    expect(finish.status).toBe("ok");
    expect(finish.summary.seq).toBe(harness.assembler.results.length);
    expect(harness.assembler.results.at(-1)?.type).toBe("stream.summary");
    expect(harness.assembler.exitCode).toBe(0);

    const summary = summaryPayload(harness.assembler);
    const revision = harness.assembler.registry.resolve("status")!.revision;
    expect(summary.commands).toEqual([
      { commandId: "status", name: "status", revision },
    ]);
    expect(summary.revisions).toEqual([{ commandId: "status", revision }]);
    expect(summary.pending).toEqual([]);
  });
});

describe("sealing", () => {
  test("appending to a sealed script is rejected", async () => {
    const harness = new Harness();

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(await harness.send("script.seal", { commandId: "status", scriptId: "main" }));

    const error = rejected(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: "late",
      }),
    );

    expect(error.code).toBe("script_sealed");
  });

  test("binding an unsealed script is rejected and no handler is registered", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );

    const error = rejected(
      await harness.send("command.bind", {
        commandId: "status",
        handler: { scriptId: "main", export: "run" },
      }),
    );

    expect(error.code).toBe("script_unsealed");
    expect(assembler.commands[0]?.handler).toBeUndefined();
    expect(assembler.registry.resolve("status")).toBeUndefined();
  });

  test("an unsealed script never reaches the registry", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );

    const error = rejected(await harness.send("command.commit", { commandId: "status" }));

    expect(error.code).toBe("command_unbound");
    expect(assembler.registry.list()).toEqual([]);
    expect(assembler.toCliConfig().commands).toEqual({});
    expect(committed(assembler)).toEqual([]);
  });
});

describe("dependency ordering", () => {
  test("a command waits for its dependency and commits right after it", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "deploy", { requires: ["base"] });

    expect(assembler.registry.has("deploy")).toBe(false);
    expect(assembler.commands.find((command) => command.id === "deploy")?.status).toBe(
      "pending",
    );
    expect(committed(assembler)).toEqual([]);

    await assemble(harness, "base");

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

  test("a failed dependency never lets its dependant commit", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "deploy", { requires: ["base"] });
    applied(
      await harness.send("command.create", {
        commandId: "base",
        spec: { description: "Base command" },
      }),
    );

    const error = rejected(await harness.send("command.commit", { commandId: "base" }));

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

  test("unresolved dependencies fail at the end of the stream", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "deploy", { requires: ["base"] });

    const finish = assembler.finish();

    expect(finish.status).toBe("rejected");
    expect(finish.error?.code).toBe("dependency_unresolved");
    expect(finish.error?.details.commandId).toBe("deploy");
    expect(summaryPayload(assembler).pending).toEqual([
      { commandId: "deploy", dependencies: ["base"] },
    ]);
    expect(assembler.exitCode).toBe(2);
  });

  test("self-edges and cycles are rejected", async () => {
    const self = new Harness();
    declareCli(self);
    applied(
      await self.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    expect(
      rejected(await self.send("dependency.declare", { commandId: "status", requires: "status" }))
        .code,
    ).toBe("dependency_cycle");

    const cycle = new Harness();
    declareCli(cycle);
    applied(
      await cycle.send("command.create", {
        commandId: "a",
        spec: { description: "Command A" },
      }),
    );
    applied(
      await cycle.send("command.create", {
        commandId: "b",
        spec: { description: "Command B" },
      }),
    );
    applied(await cycle.send("dependency.declare", { commandId: "a", requires: "b" }));
    expect(
      rejected(await cycle.send("dependency.declare", { commandId: "b", requires: "a" })).code,
    ).toBe("dependency_cycle");
  });
});

describe("duplicate identifiers and revisions", () => {
  test("a duplicate command without a new revision is rejected", async () => {
    const harness = new Harness();

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );

    const error = rejected(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status again" },
      }),
    );

    expect(error.code).toBe("duplicate_command");
  });

  test("a committed command can be redefined as a new revision", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "status");
    const first = assembler.registry.resolve("status")!;

    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status again" },
      }),
    );

    // Пока новая ревизия не закоммичена, действует прежняя.
    expect(assembler.registry.resolve("status")?.revision).toBe(first.revision);

    await sealAndCommit(harness, "status", { description: "Show status again" });

    const current = assembler.registry.resolve("status")!.revision;

    expect(assembler.registry.revisions("status").map((revision) => revision.revision)).toEqual([
      first.revision,
      current,
    ]);
    expect(current).not.toBe(first.revision);
    expect(assembler.registry.resolve("status")?.spec.description).toBe("Show status again");
  });

  test("a duplicate script id is rejected", async () => {
    const harness = new Harness();

    await declareCli(harness);
    applied(
      await harness.send("command.create", {
        commandId: "status",
        spec: { description: "Show status" },
      }),
    );
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );

    const error = rejected(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "js",
      }),
    );

    expect(error.code).toBe("duplicate_script");
  });

  test("cli.create is applied at most once and requires the handshake", async () => {
    const harness = new Harness();
    await declareCli(harness);
    expect(rejected(await harness.send("cli.create", { name: "again" })).code).toBe("cli_exists");

    const missing = new Assembler();
    const hello = await missing.accept(helloEvent());
    expect(hello.status).toBe("hello");
    expect(
      rejected(
        await missing.accept({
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
  test("an identical replay produces a warning and changes nothing", async () => {
    const harness = new Harness();
    const { assembler } = harness;
    const event: StreamEvent = {
      seq: 2,
      type: "cli.create",
      id: "cli-1",
      payload: { name: "demo" },
    };

    expect((await assembler.accept(event)).status).toBe("applied");
    const replay = await assembler.accept(event);

    expect(replay.status).toBe("duplicate");
    if (replay.status !== "duplicate") {
      throw new Error("expected duplicate");
    }
    expect(replay.warning.code).toBe("event_duplicate");
    expect(replay.results.at(-1)?.type).toBe("stream.warning");

    applied(
      await assembler.accept({
        seq: 3,
        type: "command.create",
        id: "command-1",
        payload: { commandId: "status", spec: { description: "Show status" } },
      }),
    );
    expect(assembler.cli?.name).toBe("demo");
  });

  test("an applied id with different content is a conflict", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    applied(
      await assembler.accept({
        seq: 2,
        type: "cli.create",
        id: "cli-1",
        payload: { name: "demo" },
      }),
    );

    const error = rejected(
      await assembler.accept({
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


interface SigningKey {
  readonly keyId: string;
  readonly publicKey: Uint8Array;
  readonly privateKey: CryptoKey;
}

let signingKeyPromise: Promise<SigningKey> | undefined;

async function releaseKey(): Promise<SigningKey> {
  signingKeyPromise ??= (async () => {
    const pair = (await crypto.subtle.generateKey(
      { name: "Ed25519" } as never,
      true,
      ["sign", "verify"] as never,
    )) as CryptoKeyPair;
    const raw = await crypto.subtle.exportKey("raw", pair.publicKey);

    return {
      keyId: "release",
      publicKey: new Uint8Array(raw),
      privateKey: pair.privateKey,
    };
  })();

  return signingKeyPromise;
}

async function signWith(key: SigningKey, digest: string): Promise<RevisionSignature> {
  const signature = await crypto.subtle.sign(
    "Ed25519" as never,
    key.privateKey,
    new TextEncoder().encode(digest) as never,
  );

  return {
    keyId: key.keyId,
    value: Buffer.from(new Uint8Array(signature)).toString("base64url"),
  };
}

function revisionContent(description = "Command status") {
  return {
    metadata: {
      streamId: "stream-1",
      protocolVersion: "1.0.0",
      commandId: "status",
      name: "status",
    },
    spec: { description },
    scripts: [{ scriptId: "main", language: "ts" as const, source: SCRIPT }],
  };
}

async function createCommand(harness: Harness, description = "Command status"): Promise<void> {
  applied(
    await harness.send("command.create", {
      commandId: "status",
      spec: { description },
    }),
  );
}

describe("revisions", () => {
  test("command.commit creates a content-addressed revision", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "status");

    const revision = assembler.resolveRevision("status");
    expect(revision).toBeDefined();
    expect(revision!.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(revision!.digest).toBe(revisionDigest(revision!));
    expect(revision!.metadata).toEqual(revisionContent().metadata);
    expect(revision!.spec).toEqual({ description: "Command status" });
    expect(revision!.scripts).toEqual(revisionContent().scripts);
    expect(revision!.signature).toBeUndefined();

    expect(assembler.registry.resolve("status")?.revision).toBe(revision!.digest);
    expect(committed(assembler).map((payload) => payload.revision)).toEqual([
      revision!.digest,
    ]);

    assembler.finish();
    expect(summaryPayload(assembler).commands[0]?.revision).toBe(revision!.digest);
    expect(summaryPayload(assembler).revisions[0]?.revision).toBe(revision!.digest);
  });

  test("script.seal rejects a mismatched declared digest without sealing", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await createCommand(harness);
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );

    const error = rejected(
      await harness.send("script.seal", {
        commandId: "status",
        scriptId: "main",
        digest: scriptDigest("other"),
      }),
    );

    expect(error.code).toBe("revision_digest_mismatch");
    expect(error.details.expected).toBe(scriptDigest(SCRIPT));

    const script = assembler.commands[0]?.scripts.get("main");
    expect(script?.sealed).toBe(false);
    expect(script?.source).toBeUndefined();
    expect(assembler.registry.list()).toEqual([]);
  });

  test("script.seal accepts a matching declared digest", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await createCommand(harness);
    applied(
      await harness.send("script.create", {
        commandId: "status",
        scriptId: "main",
        language: "ts",
      }),
    );
    applied(
      await harness.send("script.append", {
        commandId: "status",
        scriptId: "main",
        chunk: SCRIPT,
      }),
    );
    applied(
      await harness.send("script.seal", {
        commandId: "status",
        scriptId: "main",
        digest: scriptDigest(SCRIPT),
      }),
    );
    applied(
      await harness.send("command.bind", {
        commandId: "status",
        handler: { scriptId: "main", export: "run" },
      }),
    );
    applied(await harness.send("command.commit", { commandId: "status" }));

    expect(assembler.registry.has("status")).toBe(true);
  });

  test("a rejected commit digest leaves the previous revision registered", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "status");
    const first = assembler.resolveRevision("status")!;

    await createCommand(harness, "Show status again");
    await defineCommand(harness, "status");

    const error = rejected(
      await harness.send("command.commit", {
        commandId: "status",
        digest: scriptDigest("wrong"),
      }),
    );

    expect(error.code).toBe("revision_digest_mismatch");
    expect(assembler.registry.resolve("status")?.revision).toBe(first.digest);
    expect(assembler.registry.revisions("status")).toHaveLength(1);
    expect(assembler.revisions.revisions("status")).toEqual([first]);
    expect(assembler.resolveRevision("status")).toBe(first);
  });

  test("signature policy rejects unsigned and invalid commits", async () => {
    const key = await releaseKey();
    const options = {
      signaturePolicy: "require" as const,
      trustedKeys: { [key.keyId]: key.publicKey },
    };

    const unsigned = new Harness(options);
    await declareCli(unsigned);
    await createCommand(unsigned);
    await defineCommand(unsigned, "status");

    const missing = rejected(
      await unsigned.send("command.commit", { commandId: "status" }),
    );
    expect(missing.code).toBe("revision_signature_required");
    expect(unsigned.assembler.registry.list()).toEqual([]);
    expect(unsigned.assembler.revisions.revisions("status")).toEqual([]);

    const invalid = new Harness(options);
    await declareCli(invalid);
    await createCommand(invalid);
    await defineCommand(invalid, "status");

    const bad = rejected(
      await invalid.send("command.commit", {
        commandId: "status",
        signature: await signWith(key, scriptDigest("wrong")),
      }),
    );
    expect(bad.code).toBe("revision_signature_invalid");
    expect(invalid.assembler.registry.list()).toEqual([]);
    expect(invalid.assembler.revisions.revisions("status")).toEqual([]);
  });

  test("a valid signature commits the revision", async () => {
    const key = await releaseKey();
    const harness = new Harness({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });
    const { assembler } = harness;

    await declareCli(harness);
    await createCommand(harness);
    await defineCommand(harness, "status");

    const digest = revisionDigest(revisionContent());
    const signature = await signWith(key, digest);
    applied(
      await harness.send("command.commit", {
        commandId: "status",
        digest,
        signature,
      }),
    );

    expect(assembler.registry.resolve("status")?.revision).toBe(digest);

    const pinned = await assembler.pinRevision("status");
    expect(pinned.digest).toBe(digest);
    expect(pinned.signature).toEqual(signature);
  });

  test("a pinned revision does not change when a newer one commits", async () => {
    const harness = new Harness();
    const { assembler } = harness;

    await declareCli(harness);
    await assemble(harness, "status");

    const first = assembler.resolveRevision("status")!;
    const pinned = await assembler.pinRevision("status");

    await assemble(harness, "status", { description: "Second" });
    const second = assembler.resolveRevision("status")!;

    expect(second.digest).not.toBe(first.digest);
    expect(pinned).toBe(first);
    expect(pinned.digest).toBe(first.digest);
    expect(pinned.spec.description).toBe("Command status");
    expect(assembler.resolveRevision("status", first.digest)).toBe(first);
    expect((await assembler.pinRevision("status")).digest).toBe(second.digest);
  });

  test("pin refuses a command that is not committed", async () => {
    const harness = new Harness();

    await expect(harness.assembler.pinRevision("status")).rejects.toMatchObject({
      code: "revision_unknown",
    });
    expect(harness.assembler.resolveRevision("status")).toBeUndefined();
  });
});
