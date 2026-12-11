import { describe, expect, test } from "bun:test";
import { Readable, Writable } from "node:stream";
import type { StreamEvent } from "../../packages/protocol/src";
import { StdioTransport } from "../../packages/transports/src";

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

class SlowWritable extends Writable {
  readonly chunks: string[] = [];
  readonly pending: Array<(error?: Error | null) => void> = [];

  constructor() {
    super({ highWaterMark: 1 });
  }

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(chunk.toString());
    this.pending.push(callback);
  }

  text(): string {
    return this.chunks.join("");
  }
}

function event(seq: number, type = "stream.warning"): StreamEvent {
  return {
    seq,
    type,
    id: `event-${seq}`,
    payload: { code: "test", message: `event ${seq}` },
  };
}

function createTransport(input: Readable): {
  transport: StdioTransport;
  output: MemoryWritable;
  diagnostics: MemoryWritable;
} {
  const output = new MemoryWritable();
  const diagnostics = new MemoryWritable();

  return {
    transport: new StdioTransport({ input, output, diagnostics }),
    output,
    diagnostics,
  };
}

describe("stdio transport", () => {
  test("reads stdin to EOF and writes only JSONL to stdout", async () => {
    const input = Readable.from([
      '{"seq":1,"type":"stream.hello","id":"hello-1","payload":{}}\n\n',
      '{"seq":2,"type":"cli.create","id":"cli-1","payload":{"name":"demo"}}',
    ]);
    const { transport, output, diagnostics } = createTransport(input);
    const handled: number[] = [];

    await transport.read(async (_value, line) => {
      handled.push(line);
      await transport.write(event(line));
      transport.diagnostic(`handled line ${line}`);
    });

    expect(handled).toEqual([1, 3]);

    const lines = output.text().trimEnd().split("\n");
    expect(lines.map((line) => JSON.parse(line))).toEqual([event(1), event(3)]);
    expect(diagnostics.text()).toBe("handled line 1\nhandled line 3\n");
  });

  test("ends cleanly on empty input", async () => {
    const { transport, output, diagnostics } = createTransport(Readable.from([]));

    await transport.read(() => {
      throw new Error("must not receive an event");
    });

    expect(output.text()).toBe("");
    expect(diagnostics.text()).toBe("");
  });

  test("reads a final line without a newline", async () => {
    const { transport } = createTransport(
      Readable.from(['{"seq":1,"type":"cli.create","id":"cli-1"}']),
    );
    const seen: number[] = [];

    await transport.read((_value, line) => {
      seen.push(line);
    });

    expect(seen).toEqual([1]);
  });

  test("reports a malformed line and applies no events after it", async () => {
    const { transport } = createTransport(
      Readable.from([
        '{"seq":1,"type":"cli.create","id":"cli-1"}\n',
        '{"seq":2,"type":',
      ]),
    );
    const seen: number[] = [];

    await expect(
      transport.read((_value, line) => {
        seen.push(line);
      }),
    ).rejects.toMatchObject({ code: "codec_malformed_line", line: 2 });

    expect(seen).toEqual([1]);
  });

  test("waits for backpressure before writing the next event", async () => {
    const output = new SlowWritable();
    const transport = new StdioTransport({
      input: Readable.from([]),
      output,
      diagnostics: new MemoryWritable(),
    });

    const first = transport.write(event(1));
    expect(output.chunks).toHaveLength(1);

    const second = transport.write(event(2));
    expect(output.chunks).toHaveLength(1);

    output.pending.shift()?.();
    await first;
    await Bun.sleep(0);

    expect(output.chunks).toHaveLength(2);
    output.pending.shift()?.();
    await second;
    await transport.flush();

    expect(output.text()).toBe(`${JSON.stringify(event(1))}\n${JSON.stringify(event(2))}\n`);
  });

  test("keeps diagnostics out of stdout", () => {
    const output = new MemoryWritable();
    const diagnostics = new MemoryWritable();
    const transport = new StdioTransport({
      input: Readable.from([]),
      output,
      diagnostics,
    });

    transport.diagnostic("no newline");
    transport.diagnostic("with newline\n");

    expect(output.text()).toBe("");
    expect(diagnostics.text()).toBe("no newline\nwith newline\n");
  });
});
