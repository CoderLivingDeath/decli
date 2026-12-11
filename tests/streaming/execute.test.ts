import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StreamEvent } from "../../packages/protocol/src";
import {
  Assembler,
  RevisionError,
  RevisionStore,
  materializeRevision,
  type CommandRegistry,
  type Revision,
  type RevisionContent,
} from "../../packages/streaming/src";
import { executeRevision } from "../../packages/core/src";

const MARKER_ENV = "DECLI_EXEC_MARKER";
const GATE_ENV = "DECLI_EXEC_GATE";

let keyCounter = 0;
let definitionCounter = 0;
const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-exec-test-"));
  roots.push(dir);
  return dir;
}

afterEach(async () => {
  delete process.env[MARKER_ENV];
  delete process.env[GATE_ENV];

  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

/** Handler с реальным побочным эффектом: пишет строку в файл из env. */
function markerScript(version: string, gate = false): string {
  return [
    'import { appendFileSync, existsSync } from "node:fs";',
    "export async function run(): Promise<number> {",
    `  appendFileSync(process.env.${MARKER_ENV}!, "${version}\\n");`,
    ...(gate
      ? [
          `  while (!existsSync(process.env.${GATE_ENV}!)) {`,
          "    await Bun.sleep(10);",
          "  }",
        ]
      : []),
    "  return 0;",
    "}",
    "",
  ].join("\n");
}

interface CommandOptions {
  readonly description?: string;
  readonly source?: string;
  readonly seal?: boolean;
  readonly digest?: string;
}

/** События одной команды без hello/cli.create; seq выставляется в stream(). */
function commandEvents(commandId: string, options: CommandOptions = {}): StreamEvent[] {
  const description = options.description ?? `${commandId} command`;
  const source = options.source ?? 'export function run(): number {\n  return 0;\n}\n';
  const id = `${commandId}-${(definitionCounter += 1)}`;
  const events: StreamEvent[] = [
    {
      seq: 0,
      type: "command.create",
      id: `${id}-create`,
      payload: { commandId, spec: { description } },
    },
    {
      seq: 0,
      type: "script.create",
      id: `${id}-script`,
      payload: { commandId, scriptId: "main", language: "ts" },
    },
    {
      seq: 0,
      type: "script.append",
      id: `${id}-append`,
      payload: { commandId, scriptId: "main", chunk: source },
    },
    {
      seq: 0,
      type: "command.bind",
      id: `${id}-bind`,
      payload: { commandId, handler: { scriptId: "main", export: "run" } },
    },
  ];

  if (options.seal === false) {
    return events;
  }

  return [
    ...events.slice(0, 3),
    {
      seq: 0,
      type: "script.seal",
      id: `${id}-seal`,
      payload: { commandId, scriptId: "main" },
    },
    ...events.slice(3),
    {
      seq: 0,
      type: "command.commit",
      id: `${id}-commit`,
      payload: {
        commandId,
        ...(options.digest === undefined ? {} : { digest: options.digest }),
      },
    },
  ];
}

function stream(...commands: readonly StreamEvent[][]): StreamEvent[] {
  const raw = [
    {
      seq: 0,
      type: "stream.hello",
      id: "hello-1",
      payload: {
        streamId: `stream-exec-${(keyCounter += 1)}`,
        protocolVersion: "1.0.0",
        capabilities: [],
      },
    },
    {
      seq: 0,
      type: "cli.create",
      id: "cli-1",
      payload: { name: "demo", description: "Demo CLI" },
    },
    ...commands.flat(),
  ];

  return raw.map((event, index) => ({ ...event, seq: index + 1 }) as StreamEvent);
}

async function apply(assembler: Assembler, events: readonly StreamEvent[]): Promise<void> {
  for (const event of events) {
    const acceptance = await assembler.accept(event);

    if (acceptance.status === "rejected") {
      throw acceptance.error;
    }
  }
}

async function rejection(promise: Promise<unknown>): Promise<RevisionError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RevisionError) {
      return error;
    }

    throw error;
  }

  throw new Error("expected the promise to reject");
}

function written(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

async function waitForMarker(file: string, text: string): Promise<void> {
  const deadline = Date.now() + 5000;

  while (!written(file).includes(text)) {
    if (Date.now() > deadline) {
      throw new Error(`handler did not reach the gate; marker is "${written(file)}"`);
    }

    await Bun.sleep(10);
  }
}

describe("revision materialization and execution", () => {
  test("a committed command runs a real handler before the next command commits", async () => {
    const root = await tempRoot();
    const marker = join(root, "runs.txt");
    process.env[MARKER_ENV] = marker;

    const first = commandEvents("first", { source: markerScript("first") });
    const second = commandEvents("second", { source: markerScript("second") });
    const events = stream(first, second);
    const assembler = new Assembler();

    await apply(assembler, events.slice(0, 2 + first.length));

    const help = await executeRevision(assembler, { commandId: "first", argv: ["--help"], tempDir: root });
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("first");
    expect(assembler.toCliConfig().commands.second).toBeUndefined();

    const result = await executeRevision(assembler, {
      commandId: "first",
      argv: ["first"],
      tempDir: root,
    });

    expect(result.exitCode).toBe(0);
    expect(result.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(written(marker)).toBe("first\n");

    // Вторая команда ещё не закоммичена: её нет ни в help, ни в dispatch.
    expect((await rejection(executeRevision(assembler, { commandId: "second", tempDir: root }))).code).toBe(
      "revision_unknown",
    );

    await apply(assembler, events.slice(2 + first.length));

    expect(
      (await executeRevision(assembler, { commandId: "second", argv: ["second"], tempDir: root })).exitCode,
    ).toBe(0);
    expect(written(marker)).toBe("first\nsecond\n");
    expect(await readdir(root)).not.toContain("decli-run-");
  });

  test("criterion 2: an unsealed script never reaches disk or a handler", async () => {
    const root = await tempRoot();
    const marker = join(root, "runs.txt");
    process.env[MARKER_ENV] = marker;
    const assembler = new Assembler();

    const error = await (async () => {
      try {
        await apply(
          assembler,
          stream(commandEvents("status", { source: markerScript("unsealed"), seal: false })),
        );
      } catch (rejection) {
        return rejection;
      }

      throw new Error("expected the unsealed bind to be rejected");
    })();

    expect((error as { code?: string }).code).toBe("script_unsealed");
    expect(assembler.registry.list()).toEqual([]);

    expect(
      (await rejection(executeRevision(assembler, { commandId: "status", tempDir: root }))).code,
    ).toBe("revision_unknown");
    expect(written(marker)).toBe("");
    expect(await readdir(root)).not.toContain("decli-run-");
  });

  test("criterion 3: a wrong digest is never committed, materialized or executed", async () => {
    const root = await tempRoot();
    const marker = join(root, "runs.txt");
    process.env[MARKER_ENV] = marker;
    const assembler = new Assembler();

    const error = await (async () => {
      try {
        await apply(
          assembler,
          stream(
            commandEvents("status", {
              source: markerScript("bad-digest"),
              digest: `sha256:${"0".repeat(64)}`,
            }),
          ),
        );
      } catch (rejection) {
        return rejection;
      }

      throw new Error("expected the digest mismatch to be rejected");
    })();

    expect((error as { code?: string }).code).toBe("revision_digest_mismatch");
    expect(assembler.registry.list()).toEqual([]);

    expect(
      (await rejection(executeRevision(assembler, { commandId: "status", tempDir: root }))).code,
    ).toBe("revision_unknown");
    expect(written(marker)).toBe("");
    expect(await readdir(root)).not.toContain("decli-run-");
  });

  test("verification runs before any file is written", async () => {
    const root = await tempRoot();
    const content: RevisionContent = {
      metadata: {
        streamId: "stream-tampered",
        protocolVersion: "1.0.0",
        commandId: "status",
        name: "status",
      },
      spec: { description: "Status" },
      scripts: [{ scriptId: "main", language: "ts", source: markerScript("tampered") }],
      handler: { scriptId: "main", exportName: "run" },
    };
    const store = new RevisionStore();
    const revision = await store.commit(content);
    const tampered: Revision = {
      ...revision,
      scripts: [{ ...revision.scripts[0]!, source: `${revision.scripts[0]!.source} ` }],
    };
    const fakeStore = {
      resolve: () => tampered,
      verify: (value: Revision) => store.verify(value),
    } as unknown as RevisionStore;
    const fakeRegistry = {
      resolve: () => ({
        commandId: "status",
        name: "status",
        revision: revision.digest,
        spec: revision.spec,
        scripts: revision.scripts,
      }),
      revisions: () => [{ commandId: "status", name: "status", revision: revision.digest }],
    } as unknown as CommandRegistry;

    const error = await rejection(
      materializeRevision(fakeRegistry, fakeStore, "status", "latest", { dir: root }),
    );

    expect(error.code).toBe("revision_digest_mismatch");
    expect(await readdir(root)).toEqual([]);
  });

  test("criterion 7: a running handler stays on its revision, the next run takes latest", async () => {
    const root = await tempRoot();
    const tempDir = join(root, "tmp");
    const marker = join(root, "runs.txt");
    const gate = join(root, "gate");
    process.env[MARKER_ENV] = marker;
    process.env[GATE_ENV] = gate;

    const first = commandEvents("status", {
      description: "Show status",
      source: markerScript("v1", true),
    });
    const second = commandEvents("status", {
      description: "Show status again",
      source: markerScript("v2"),
    });
    const events = stream(first, second);
    const assembler = new Assembler();

    // hello + cli.create + первое определение; вторая ревизия ещё не пришла.
    await apply(assembler, events.slice(0, 2 + first.length));

    const pinned = await assembler.pinRevision("status");
    expect(pinned.spec.description).toBe("Show status");

    const running = executeRevision(assembler, {
      commandId: "status",
      argv: ["status"],
      tempDir,
    });

    await waitForMarker(marker, "v1");

    // Новый commit приходит, пока handler ещё держится на gate.
    await apply(assembler, events.slice(2 + first.length));

    const latest = assembler.resolveRevision("status");
    expect(latest).toBeDefined();
    expect(latest!.digest).not.toBe(pinned.digest);
    expect(latest!.spec.description).toBe("Show status again");

    await writeFile(gate, "");

    const firstResult = await running;
    expect(firstResult.exitCode).toBe(0);
    expect(firstResult.revision).toBe(pinned.digest);
    expect(written(marker)).toBe("v1\n");

    // Следующий запуск разрешает новый latest.
    const secondResult = await executeRevision(assembler, {
      commandId: "status",
      argv: ["status"],
      tempDir,
    });

    expect(secondResult.exitCode).toBe(0);
    expect(secondResult.revision).toBe(latest!.digest);
    expect(written(marker)).toBe("v1\nv2\n");

    // Явная ссылка на старый digest по-прежнему запускает старую ревизию.
    const explicit = await executeRevision(assembler, {
      commandId: "status",
      reference: pinned.digest,
      argv: ["status"],
      tempDir,
    });

    expect(explicit.exitCode).toBe(0);
    expect(explicit.revision).toBe(pinned.digest);
    expect(written(marker)).toBe("v1\nv2\nv1\n");
  });
});
