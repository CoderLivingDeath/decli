import { afterEach, describe, expect, test } from "bun:test";
import {
  GenerationError,
  HttpGenerationAdapter,
  MAX_RESPONSE_BYTES,
  createAdapter,
  type GenerationRequest,
} from "../../packages/generation/src/index";

const servers: Array<ReturnType<typeof Bun.serve>> = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.stop(true);
  }
});

interface Stub {
  readonly url: string;
  readonly requests: Array<{
    method: string;
    headers: Headers;
    body: string;
  }>;
}

function startStub(
  handler: (request: Request, body: string) => Response | Promise<Response>,
): Stub {
  const requests: Stub["requests"] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text();
      requests.push({ method: request.method, headers: request.headers, body });
      return handler(request, body);
    },
  });
  servers.push(server);

  return { url: `http://127.0.0.1:${server.port}/next-step`, requests };
}

function json(value: unknown, status = 200, contentType = "application/json"): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": contentType },
  });
}

const STOP = { protocolVersion: 1, decision: "stop", reason: "done" };

function request(): GenerationRequest {
  const result = {
    id: "inspect",
    source: "declared" as const,
    status: "completed" as const,
    exitCode: 0,
    stdout: "recorded inspect\n",
    stderr: "",
    truncated: false,
    durationMs: 3,
  };

  return {
    protocolVersion: 1,
    runId: "run-http",
    workflow: {
      name: "generation",
      digest: "sha256:test",
      steps: [{ id: "inspect", command: "record", source: "declared" }],
    },
    commands: [
      { path: "record", args: [{ name: "label", required: true }], options: [] },
    ],
    history: [result],
    lastResult: result,
    remainingSteps: 7,
    limits: { maxOutputBytes: 16 * 1024 },
  };
}

function adapterFor(url: string, options: Partial<ConstructorParameters<typeof HttpGenerationAdapter>[0]> = {}): HttpGenerationAdapter {
  return new HttpGenerationAdapter({ endpoint: url, timeoutMs: 1000, ...options });
}

describe("HTTP generation adapter", () => {
  test("posts the request as JSON with accept and a bearer token from env", async () => {
    const stub = startStub(() => json(STOP));
    const adapter = adapterFor(stub.url, {
      tokenEnv: "DECLI_GENERATION_TOKEN",
      env: { DECLI_GENERATION_TOKEN: "token-sentinel" },
    });

    const response = await adapter.propose(request());

    expect(response).toEqual(STOP);
    expect(stub.requests).toHaveLength(1);
    const sent = stub.requests[0]!;
    expect(sent.method).toBe("POST");
    expect(sent.headers.get("content-type")).toBe("application/json");
    expect(sent.headers.get("accept")).toBe("application/json");
    expect(sent.headers.get("authorization")).toBe("Bearer token-sentinel");
    expect(JSON.parse(sent.body)).toEqual(request());
    expect(sent.body).not.toContain("token-sentinel");
  });

  test("sends no authorization header without tokenEnv or a missing value", async () => {
    const stub = startStub(() => json(STOP));

    await adapterFor(stub.url).propose(request());
    await adapterFor(stub.url, {
      tokenEnv: "DECLI_GENERATION_TOKEN",
      env: {},
    }).propose(request());

    expect(stub.requests[0]!.headers.get("authorization")).toBeNull();
    expect(stub.requests[1]!.headers.get("authorization")).toBeNull();
  });

  test("reports a non-2xx status without echoing the body", async () => {
    const stub = startStub(() => json({ error: "internal-detail-sentinel" }, 500));
    const adapter = adapterFor(stub.url);

    const error = (await adapter.propose(request()).catch((caught) => caught)) as GenerationError;

    expect(error).toBeInstanceOf(GenerationError);
    expect(error.kind).toBe("adapter-unavailable");
    expect(error.message).toContain("status 500");
    expect(error.message).not.toContain("internal-detail-sentinel");
  });

  test("rejects a non-JSON content type", async () => {
    const stub = startStub(() => json(STOP, 200, "text/html"));

    const error = (await adapterFor(stub.url).propose(request()).catch((caught) => caught)) as GenerationError;

    expect(error.kind).toBe("malformed-response");
    expect(error.message).toContain("non-JSON content type");
  });

  test("rejects a body over 256 KiB", async () => {
    const stub = startStub(
      () => json({ ...STOP, padding: "x".repeat(MAX_RESPONSE_BYTES) }),
    );

    const error = (await adapterFor(stub.url).propose(request()).catch((caught) => caught)) as GenerationError;

    expect(error.kind).toBe("malformed-response");
    expect(error.message).toContain("more than");
  });

  test("rejects invalid JSON", async () => {
    const stub = startStub(
      () => new Response("{not json", { headers: { "content-type": "application/json" } }),
    );

    const error = (await adapterFor(stub.url).propose(request()).catch((caught) => caught)) as GenerationError;

    expect(error.kind).toBe("malformed-response");
    expect(error.message).toContain("invalid JSON");
  });

  test("aborts on timeout and makes one attempt", async () => {
    const stub = startStub(async () => {
      await Bun.sleep(300);
      return json(STOP);
    });

    const error = (await adapterFor(stub.url, { timeoutMs: 50 })
      .propose(request())
      .catch((caught) => caught)) as GenerationError;

    expect(error.kind).toBe("adapter-unavailable");
    expect(error.message).toContain("timed out");
    expect(stub.requests).toHaveLength(1);
  });

  test("reports a network failure as adapter unavailable", async () => {
    const stub = startStub(() => json(STOP));
    for (const server of servers.splice(0)) {
      server.stop(true);
    }

    const error = (await adapterFor(stub.url).propose(request()).catch((caught) => caught)) as GenerationError;

    expect(error.kind).toBe("adapter-unavailable");
    expect(error.message).toContain("is unavailable");
    expect(error.message).not.toContain("token");
  });

  test("refuses to follow a redirect", async () => {
    const target = startStub(() => json(STOP));
    const stub = startStub(
      () => new Response(null, { status: 302, headers: { location: target.url } }),
    );

    const error = (await adapterFor(stub.url).propose(request()).catch((caught) => caught)) as GenerationError;

    expect(error.kind).toBe("adapter-unavailable");
    expect(target.requests).toHaveLength(0);
  });

  test("createAdapter selects the HTTP adapter and enforces transport rules", async () => {
    expect(
      createAdapter({
        adapter: "http",
        endpoint: "https://generator.example/v1/next-step",
        timeoutMs: 1000,
        maxSteps: 8,
      }).id,
    ).toBe("http");

    expect(
      () => new HttpGenerationAdapter({ endpoint: "http://generator.example/v1" }),
    ).toThrow("must use https outside loopback");
    expect(
      () => new HttpGenerationAdapter({ endpoint: "/v1/next-step" }),
    ).toThrow("must be an absolute URL");
  });
});
