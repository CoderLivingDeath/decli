import { GenerationError, type GenerationRequest } from "./contract";
import type { GenerationAdapter } from "./adapter";
import { parseEndpoint, type GenerationConfig } from "./document";

export const MAX_RESPONSE_BYTES = 256 * 1024;

export interface HttpGenerationAdapterOptions {
  readonly endpoint: string;
  readonly tokenEnv?: string;
  readonly timeoutMs?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Единственный сетевой адаптер MVP: один POST, без retry, redirect и тела в ошибках. */
export class HttpGenerationAdapter implements GenerationAdapter {
  readonly id = "http";
  readonly #endpoint: URL;
  readonly #tokenEnv: string | undefined;
  readonly #timeoutMs: number;
  readonly #env: Readonly<Record<string, string | undefined>>;

  constructor(options: HttpGenerationAdapterOptions) {
    this.#endpoint = parseEndpoint(options.endpoint);
    this.#tokenEnv = options.tokenEnv;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#env = options.env ?? process.env;
  }

  async propose(
    request: GenerationRequest,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const origin = this.#endpoint.origin;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };
    const token =
      this.#tokenEnv === undefined ? undefined : this.#env[this.#tokenEnv];

    if (token !== undefined && token !== "") {
      headers.authorization = `Bearer ${token}`;
    }

    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const signal =
      options.signal === undefined
        ? timeout
        : AbortSignal.any([options.signal, timeout]);

    let response: Response;

    try {
      response = await fetch(this.#endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(request),
        redirect: "error",
        signal,
      });
    } catch (error) {
      throw new GenerationError(
        "adapter-unavailable",
        isAbort(error)
          ? `adapter "http" endpoint ${origin} timed out after ${this.#timeoutMs}ms`
          : `adapter "http" endpoint ${origin} is unavailable: ${messageOf(error)}`,
      );
    }

    if (!response.ok) {
      throw new GenerationError(
        "adapter-unavailable",
        `adapter "http" endpoint ${origin} returned status ${response.status}`,
      );
    }

    const contentType = response.headers.get("content-type") ?? "";

    if (!isJsonContentType(contentType)) {
      throw new GenerationError(
        "malformed-response",
        `adapter "http" endpoint ${origin} returned non-JSON content type "${contentType}"`,
      );
    }

    const declared = Number(response.headers.get("content-length") ?? "");

    if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
      throw oversized(origin);
    }

    let text: string;

    try {
      text = await response.text();
    } catch (error) {
      throw new GenerationError(
        "adapter-unavailable",
        `adapter "http" endpoint ${origin} failed while reading the response: ${messageOf(error)}`,
      );
    }

    if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
      throw oversized(origin);
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new GenerationError(
        "malformed-response",
        `adapter "http" endpoint ${origin} returned invalid JSON`,
      );
    }
  }
}

/** Выбирает адаптер по generation.adapter; токен читается из env при запросе. */
export function createAdapter(
  config: GenerationConfig,
  options: { readonly env?: Readonly<Record<string, string | undefined>> } = {},
): GenerationAdapter {
  return new HttpGenerationAdapter({
    endpoint: config.endpoint,
    ...(config.tokenEnv === undefined ? {} : { tokenEnv: config.tokenEnv }),
    timeoutMs: config.timeoutMs,
    ...(options.env === undefined ? {} : { env: options.env }),
  });
}

function isJsonContentType(value: string): boolean {
  const type = value.split(";")[0]!.trim().toLowerCase();
  return type === "application/json" || type.endsWith("+json");
}

function oversized(origin: string): GenerationError {
  return new GenerationError(
    "malformed-response",
    `adapter "http" endpoint ${origin} returned more than ${MAX_RESPONSE_BYTES} bytes`,
  );
}

function isAbort(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }

  const name = (error as { name?: unknown }).name;
  return name === "AbortError" || name === "TimeoutError";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
