import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ReplayGuard,
  StreamSession,
  checkSequence,
  isAcceptedEventType,
  isCompatibleProtocolVersion,
  negotiateCapabilities,
  parseProtocolVersion,
  parseStreamHello,
  readStreamEvent,
  type ProtocolError,
  type StreamAcceptance,
  type StreamEvent,
} from "../../packages/protocol/src";

interface HelloOptions {
  seq?: number;
  id?: string;
  streamId?: string;
  protocolVersion?: string;
  capabilities?: readonly string[];
}

function helloEvent(options: HelloOptions = {}): StreamEvent {
  return {
    seq: options.seq ?? 1,
    type: "stream.hello",
    id: options.id ?? "hello-1",
    payload: {
      streamId: options.streamId ?? "stream-1",
      protocolVersion: options.protocolVersion ?? "1.0.0",
      capabilities: options.capabilities ?? [],
    },
  };
}

function event(
  seq: number,
  type: string,
  options: { id?: string; revision?: string; payload?: unknown } = {},
): StreamEvent {
  const result: StreamEvent = {
    seq,
    type,
    id: options.id ?? `${type}-${seq}`,
  };

  if (options.revision !== undefined) {
    result.revision = options.revision;
  }
  if (options.payload !== undefined) {
    result.payload = options.payload;
  }

  return result;
}

function start(capabilities: readonly string[] = []): StreamSession {
  const session = new StreamSession();
  const result = session.accept(helloEvent({ capabilities }));

  if (result.status !== "hello") {
    throw new Error(`expected hello, got ${result.status}`);
  }

  return session;
}

function applied(result: StreamAcceptance): StreamEvent {
  if (result.status !== "applied") {
    throw new Error(`expected applied, got ${result.status}`);
  }

  return result.event;
}

function rejection(result: StreamAcceptance): ProtocolError {
  if (result.status !== "rejected") {
    throw new Error(`expected rejection, got ${result.status}`);
  }

  return result.error;
}

describe("event envelope", () => {
  test("accepts a minimal event with seq, namespaced type and id", () => {
    const session = start();
    const result = session.accept({
      seq: 2,
      type: "command.create",
      id: "command-1",
    });

    expect(result.status).toBe("applied");
    expect(applied(result)).toEqual({
      seq: 2,
      type: "command.create",
      id: "command-1",
    });
  });

  test("keeps an optional revision reference", () => {
    const session = start();
    const result = session.accept(
      event(2, "command.commit", {
        id: "commit-1",
        revision: "sha256:abc",
      }),
    );

    expect(applied(result).revision).toBe("sha256:abc");
  });

  test("ignores envelope fields it does not know", () => {
    const session = start();
    const input = {
      ...event(2, "cli.create", { id: "cli-1" }),
      futureField: "ignored",
    };
    const result = session.accept(input);

    expect(applied(result)).not.toHaveProperty("futureField");
    expect(applied(result)).toEqual(event(2, "cli.create", { id: "cli-1" }));
  });

  test("rejects a malformed envelope", () => {
    const session = start();

    for (const input of [
      { seq: 0, type: "cli.create", id: "x" },
      { seq: 1.5, type: "cli.create", id: "x" },
      { seq: 2, type: "", id: "x" },
      { seq: 2, type: "cli.create" },
      null,
    ]) {
      const error = rejection(session.accept(input));
      expect(error.code).toBe("invalid_event");
      expect(typeof error.position).toBe("number");
    }

    expect(session.lastSeq).toBe(1);
  });

  test("keeps payloads opaque to the envelope", () => {
    expect(readStreamEvent({ seq: 3, type: "script.append", id: "s", payload: [1] })).toEqual({
      seq: 3,
      type: "script.append",
      id: "s",
      payload: [1],
    });
  });
});

describe("handshake", () => {
  test("accepts a compatible minor version and records capabilities", () => {
    const hello = helloEvent({
      protocolVersion: "1.4.0",
      capabilities: ["command.*", "execution.progress"],
    });
    const session = new StreamSession();
    const result = session.accept(hello);

    if (result.status !== "hello") {
      throw new Error(`expected hello, got ${result.status}`);
    }

    expect(session.hello?.payload.protocolVersion).toBe("1.4.0");
    expect(session.streamId).toBe("stream-1");
    expect(session.capabilities).toEqual(["command.*", "execution.progress"]);
    expect(result.capabilities).toEqual(["command.*", "execution.progress"]);
    expect(session.lastSeq).toBe(1);
  });

  test("rejects an incompatible major before applying anything", () => {
    const session = new StreamSession();
    const error = rejection(session.accept(helloEvent({ protocolVersion: "2.0.0" })));

    expect(error.code).toBe("protocol_version_mismatch");
    expect(error.streamId).toBe("stream-1");
    expect(error.position).toBe(1);
    expect(session.hello).toBeUndefined();
    expect(session.lastSeq).toBeUndefined();

    const after = rejection(
      session.accept({ seq: 1, type: "cli.create", id: "cli-1" }),
    );
    expect(after.code).toBe("handshake_missing");
  });

  test("rejects a stream that does not start with stream.hello", () => {
    const session = new StreamSession();
    const error = rejection(
      session.accept({ seq: 1, type: "cli.create", id: "cli-1" }),
    );

    expect(error.code).toBe("handshake_missing");
    expect(error.expectedSeq).toBe(1);
    expect(error.position).toBe(1);
    expect(error.eventId).toBe("cli-1");
  });

  test("rejects a handshake that is not the first event", () => {
    const session = start();
    const error = rejection(session.accept(helloEvent({ seq: 2, id: "hello-2" })));

    expect(error.code).toBe("handshake_duplicate");
    expect(error.streamId).toBe("stream-1");
    expect(session.lastSeq).toBe(1);
  });

  test("rejects a handshake outside seq 1", () => {
    const session = new StreamSession();
    const error = rejection(session.accept(helloEvent({ seq: 2 })));

    expect(error.code).toBe("sequence_gap");
    expect(error.expectedSeq).toBe(1);
    expect(error.position).toBe(1);
  });

  test("rejects a malformed handshake payload", () => {
    const session = new StreamSession();

    const missing = rejection(
      session.accept({ seq: 1, type: "stream.hello", id: "hello-1" }),
    );
    expect(missing.code).toBe("handshake_invalid");

    const badVersion = rejection(
      session.accept(helloEvent({ id: "hello-2", protocolVersion: "one" })),
    );
    expect(badVersion.code).toBe("handshake_invalid");
    expect(badVersion.streamId).toBe("stream-1");
  });

  test("parses stream.hello into a typed event", () => {
    const parsed = parseStreamHello(helloEvent({ capabilities: ["command.*"] }));

    expect(parsed?.payload.streamId).toBe("stream-1");
    expect(parsed?.payload.capabilities).toEqual(["command.*"]);
    expect(parseStreamHello(event(2, "cli.create"))).toBeUndefined();
  });
});

describe("protocol version", () => {
  test("parses SemVer and the shortened major.minor form", () => {
    expect(parseProtocolVersion("1.4")).toEqual({ major: 1, minor: 4, patch: 0 });
    expect(parseProtocolVersion("1.4.2")).toEqual({ major: 1, minor: 4, patch: 2 });
    expect(parseProtocolVersion("1")).toBeUndefined();
    expect(parseProtocolVersion("v1.4.0")).toBeUndefined();
    expect(parseProtocolVersion("one.two.three")).toBeUndefined();
  });

  test("accepts the same major and rejects another", () => {
    expect(isCompatibleProtocolVersion("1.0.0")).toBe(true);
    expect(isCompatibleProtocolVersion("1.9.7")).toBe(true);
    expect(isCompatibleProtocolVersion("2.0.0")).toBe(false);
    expect(isCompatibleProtocolVersion("0.9.0")).toBe(false);
  });
});

describe("capabilities and namespaces", () => {
  test("accepts standard catalogue types", () => {
    const session = start();
    const result = session.accept(event(2, "script.append", { payload: { chunk: "x" } }));

    expect(result.status).toBe("applied");
  });

  test("routes an announced wildcard type", () => {
    const session = start(["execution.*"]);
    const result = session.accept(event(2, "execution.progress"));

    expect(result.status).toBe("applied");
  });

  test("routes an announced exact type", () => {
    const session = start(["workflow.paused"]);
    const result = session.accept(event(2, "workflow.paused"));

    expect(result.status).toBe("applied");
  });

  test("rejects an unannounced type in a known namespace", () => {
    const session = start();
    const error = rejection(session.accept(event(2, "execution.progress")));

    expect(error.code).toBe("unknown_event_type");
    expect(error.streamId).toBe("stream-1");
    expect(error.eventId).toBe("execution.progress-2");
    expect(session.lastSeq).toBe(1);
  });

  test("ignores an unknown capability and does not admit its types", () => {
    expect(negotiateCapabilities(["execution.*", "telemetry.*", "command.commit"])).toEqual([
      "execution.*",
      "command.commit",
    ]);

    const session = start(["telemetry.*"]);
    expect(session.capabilities).toEqual([]);

    const error = rejection(session.accept(event(2, "telemetry.span")));
    expect(error.code).toBe("unknown_event_type");
  });

  test("rejects a type without a namespace or outside the catalogue", () => {
    const session = start();
    const error = rejection(session.accept(event(2, "ping")));

    expect(error.code).toBe("unknown_event_type");

    expect(isAcceptedEventType("command.commit", [])).toBe(true);
    expect(isAcceptedEventType("execution.progress", [])).toBe(false);
    expect(isAcceptedEventType("execution.progress", ["execution.*"])).toBe(true);
  });
});

describe("sequence and replay", () => {
  test("expects a contiguous sequence", () => {
    expect(checkSequence(1, undefined)).toBe("ok");
    expect(checkSequence(2, 1)).toBe("ok");
    expect(checkSequence(3, 1)).toBe("gap");
    expect(checkSequence(1, 1)).toBe("duplicate");
  });

  test("rejects a gap and reports the expected sequence", () => {
    const session = start();
    const error = rejection(session.accept(event(3, "cli.create", { id: "cli-3" })));

    expect(error.code).toBe("sequence_gap");
    expect(error.streamId).toBe("stream-1");
    expect(error.expectedSeq).toBe(2);
    expect(error.position).toBe(2);
    expect(error.eventId).toBe("cli-3");
    expect(session.lastSeq).toBe(1);

    expect(session.accept(event(2, "cli.create", { id: "cli-2" })).status).toBe("applied");
  });

  test("rejects a sequence number that arrives twice with a new event", () => {
    const session = start();
    session.accept(event(2, "cli.create", { id: "cli-2" }));

    const error = rejection(
      session.accept(event(2, "command.create", { id: "command-other" })),
    );

    expect(error.code).toBe("sequence_duplicate");
    expect(error.expectedSeq).toBe(3);
    expect(error.position).toBe(3);
    expect(session.lastSeq).toBe(2);
  });

  test("reports an identical replay as a warning and changes nothing", () => {
    const session = start();
    const original = event(2, "command.create", {
      id: "command-1",
      payload: { commandId: "status" },
    });
    session.accept(original);

    const result = session.accept({ ...original });

    expect(result.status).toBe("duplicate");

    if (result.status !== "duplicate") {
      throw new Error(`expected duplicate, got ${result.status}`);
    }

    expect(result.warning.code).toBe("event_duplicate");
    expect(session.lastSeq).toBe(2);

    expect(session.accept(event(3, "command.commit", { id: "commit-3" })).status).toBe(
      "applied",
    );
  });

  test("rejects the same id with different content", () => {
    const session = start();
    session.accept(event(2, "command.create", { id: "command-1", payload: { a: 1 } }));

    const error = rejection(
      session.accept(event(3, "command.create", { id: "command-1", payload: { a: 2 } })),
    );

    expect(error.code).toBe("event_id_conflict");
    expect(error.eventId).toBe("command-1");
    expect(error.streamId).toBe("stream-1");
    expect(session.lastSeq).toBe(2);
  });

  test("scopes replay detection to the stream", () => {
    const guard = new ReplayGuard();
    const original = event(2, "command.create", { id: "command-1" });

    guard.record("stream-a", original);

    expect(guard.check("stream-a", original)).toBe("replay");
    expect(guard.check("stream-b", original)).toBe("new");
    expect(
      guard.check("stream-a", event(3, "command.create", { id: "command-1" })),
    ).toBe("conflict");
  });

  test("supports an explicit position for line-based transports", () => {
    const session = start();
    const error = rejection(
      session.accept(event(3, "cli.create"), { position: 17 }),
    );

    expect(error.position).toBe(17);

    const json = error.toJSON();
    expect(json).toMatchObject({
      code: "sequence_gap",
      streamId: "stream-1",
      expectedSeq: 2,
      position: 17,
    });
  });
});

function loadFixture(name: string): StreamEvent[] {
  return readFileSync(
    fileURLToPath(new URL(`../fixtures/streaming/${name}`, import.meta.url)),
    "utf8",
  )
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as StreamEvent);
}

describe("fixture streams", () => {
  test("accepts hello-1.0 and hello-1.4 end to end", () => {
    for (const [name, version] of [
      ["hello-1.0.jsonl", "1.0.0"],
      ["hello-1.4.jsonl", "1.4.0"],
    ] as const) {
      const session = new StreamSession();
      let status: StreamAcceptance["status"] | undefined;

      for (const event of loadFixture(name)) {
        status = session.accept(event).status;

        if (status !== "hello" && status !== "applied") {
          throw new Error(`${name}: unexpected ${status}`);
        }
      }

      expect(status).toBe("applied");
      expect(session.hello?.payload.protocolVersion).toBe(version);
      expect(session.streamId).toBe(`stream-${version.replaceAll(".", "-")}`);
    }
  });

  test("rejects hello-2.0 and hello-missing before assembly", () => {
    const incompatible = rejection(new StreamSession().accept(loadFixture("hello-2.0.jsonl")[0]!));
    expect(incompatible.code).toBe("protocol_version_mismatch");

    const missing = rejection(new StreamSession().accept(loadFixture("hello-missing.jsonl")[0]!));
    expect(missing.code).toBe("handshake_missing");
  });

  test("rejects the unannounced type but routes the announced one", () => {
    const rejectedSession = new StreamSession();

    for (const event of loadFixture("unknown-type.jsonl")) {
      const result = rejectedSession.accept(event);

      if (result.status === "rejected") {
        expect(result.error.code).toBe("unknown_event_type");
        expect(result.error.eventId).toBe("progress-1");
        break;
      }
    }

    const announcedSession = new StreamSession();
    let routed = false;

    for (const event of loadFixture("announced-type.jsonl")) {
      const result = announcedSession.accept(event);

      if (result.status === "rejected") {
        throw new Error(`announced type was rejected: ${result.error.code}`);
      }

      routed = routed || (result.status === "applied" && result.event.type === "execution.progress");
    }

    expect(routed).toBe(true);
  });

  test("rejects sequence-gap at the gap", () => {
    const session = new StreamSession();
    let error: ProtocolError | undefined;

    for (const event of loadFixture("sequence-gap.jsonl")) {
      const result = session.accept(event);

      if (result.status === "rejected") {
        error = result.error;
        break;
      }
    }

    expect(error?.code).toBe("sequence_gap");
    expect(error?.expectedSeq).toBe(3);
    expect(session.lastSeq).toBe(2);
  });

  test("warns on replay and continues with the next event", () => {
    const session = new StreamSession();
    const events = loadFixture("replay.jsonl");
    const statuses = events.map((event) => session.accept(event).status);

    expect(statuses).toEqual([
      "hello",
      "applied",
      "duplicate",
      "applied",
      "applied",
      "applied",
      "applied",
      "applied",
      "applied",
    ]);
    expect(session.lastSeq).toBe(8);
  });

  test("rejects a reused id with different content", () => {
    const session = new StreamSession();
    let error: ProtocolError | undefined;

    for (const event of loadFixture("id-conflict.jsonl")) {
      const result = session.accept(event);

      if (result.status === "rejected") {
        error = result.error;
        break;
      }
    }

    expect(error?.code).toBe("event_id_conflict");
    expect(error?.eventId).toBe("cli-1");
    expect(session.lastSeq).toBe(2);
  });
});

describe("package boundaries", () => {
  test("imports no Bun API, codec or transport", () => {
    const sourceDir = fileURLToPath(
      new URL("../../packages/protocol/src/", import.meta.url),
    );
    const files = readdirSync(sourceDir).filter((file) => file.endsWith(".ts"));

    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const source = readFileSync(join(sourceDir, file), "utf8");

      expect(source).not.toMatch(/\bBun\./);
      expect(source).not.toMatch(/["']bun:/);

      for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
        expect(match[1]?.startsWith("./")).toBe(true);
      }
    }
  });
});