import { GenerationError, type GenerationRequest } from "./contract";

/** Адаптер только предлагает ответ; у него нет execute, state или filesystem API. */
export interface GenerationAdapter {
  readonly id: string;
  propose(
    request: GenerationRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<unknown>;
}

export type TestResponse =
  | unknown
  | ((request: GenerationRequest) => unknown | Promise<unknown>);

export interface TestAdapterOptions {
  readonly id?: string;
}

/** Детерминированный офлайн-адаптер: отдаёт заранее заданные ответы по порядку. */
export class TestAdapter implements GenerationAdapter {
  readonly id: string;
  readonly calls: GenerationRequest[] = [];
  readonly #responses: readonly TestResponse[];

  constructor(responses: readonly TestResponse[], options: TestAdapterOptions = {}) {
    this.id = options.id ?? "test";
    this.#responses = [...responses];
  }

  async propose(
    request: GenerationRequest,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<unknown> {
    if (options.signal?.aborted === true) {
      throw new GenerationError("adapter-unavailable", `adapter "${this.id}" aborted`);
    }

    this.calls.push(request);

    const response = this.#responses[this.calls.length - 1];

    if (response === undefined) {
      throw new GenerationError(
        "adapter-unavailable",
        `adapter "${this.id}" has no response for request ${this.calls.length}`,
      );
    }

    return typeof response === "function"
      ? await (response as (request: GenerationRequest) => unknown | Promise<unknown>)(request)
      : response;
  }
}

/** Замораживает запрос, чтобы адаптер не мог изменить переданные данные. */
export function freezeRequest<T>(value: T): T {
  return deepFreeze(value);
}

function deepFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    value.forEach(deepFreeze);
    return Object.freeze(value) as T;
  }

  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    return Object.freeze(value) as T;
  }

  return value;
}
