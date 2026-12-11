import type { CommandDescriptor, FormValues } from "@decli/sdk";

export const SESSION_META = 'meta[name="decli-session"]';
export const SESSION_HEADER = "X-Decli-Session";

/** Минимальная форма DOM-документа: токен читается и в тестах без браузера. */
export interface SessionRoot {
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
}

export function readSessionToken(root: SessionRoot): string | null {
  const content = root.querySelector(SESSION_META)?.getAttribute("content")?.trim();
  return content === undefined || content === "" ? null : content;
}

export interface RegistryState {
  status: "ok" | "unavailable";
  message?: string;
}

export interface CatalogueApp {
  name: string;
  installed: boolean;
  versions?: string[];
  latestVersion?: string | null;
  description?: string;
}

export interface Catalogue {
  apps: CatalogueApp[];
  registry: RegistryState;
}

export interface InstalledVersion {
  version: string;
  digest: string;
  installedAt: string;
}

export interface AvailableVersion {
  version: string;
  digest: string;
  revision: string;
  publishedAt: string;
  signed: boolean;
}

export interface AppDetail {
  name: string;
  installed: boolean;
  installedVersion: string | null;
  versions: InstalledVersion[];
  availableVersions: AvailableVersion[];
  description: string;
  commands: CommandDescriptor[];
  registry: RegistryState;
}

export interface InstallResult {
  name: string;
  version: string | null;
  message: string;
}

export type RunStatus = "running" | "succeeded" | "failed" | "cancelled";

export interface RunState {
  id: string;
  status: RunStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  truncated: boolean;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunInput {
  app: string;
  version?: string;
  command: string;
  values: FormValues;
}

export interface ApiClient {
  catalogue(query?: string): Promise<Catalogue>;
  app(name: string): Promise<AppDetail>;
  install(name: string, version?: string): Promise<InstallResult>;
  startRun(input: RunInput): Promise<{ runId: string }>;
  run(id: string): Promise<RunState>;
  cancelRun(id: string): Promise<RunState>;
}

export interface ApiClientOptions {
  token?: string | null;
  fetch?: typeof fetch;
  baseUrl?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** Разбирает JSON-конверт ошибки API; для не-JSON ответа остаётся статус. */
export function errorFromBody(
  body: unknown,
  status: number,
): { code: string; message: string } {
  const envelope = body as { error?: { code?: unknown; message?: unknown } } | null;
  return {
    code: typeof envelope?.error?.code === "string" ? envelope.error.code : "http_error",
    message:
      typeof envelope?.error?.message === "string"
        ? envelope.error.message
        : `request failed with status ${status}`,
  };
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const token = options.token ?? null;
  const load = options.fetch ?? globalThis.fetch;
  const baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (token !== null) {
      headers[SESSION_HEADER] = token;
    }
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let response: Response;
    try {
      response = await load(`${baseUrl}${path}`, { ...init, headers });
    } catch (error) {
      throw new ApiError(0, "network_error", messageOf(error));
    }

    const text = await response.text();
    let body: unknown = null;
    if (text !== "") {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }

    if (!response.ok) {
      const { code, message } = errorFromBody(body, response.status);
      throw new ApiError(response.status, code, message);
    }
    return body as T;
  }

  return {
    catalogue: (query = "") => {
      const trimmed = query.trim();
      return request<Catalogue>(
        `/api/v1/apps${trimmed === "" ? "" : `?q=${encodeURIComponent(trimmed)}`}`,
      );
    },
    app: (name) => request<AppDetail>(`/api/v1/apps/${encodeURIComponent(name)}`),
    install: (name, version) =>
      request<InstallResult>("/api/v1/installs", {
        method: "POST",
        body: JSON.stringify(version === undefined ? { name } : { name, version }),
      }),
    startRun: (input) =>
      request<{ runId: string }>("/api/v1/runs", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    run: (id) => request<RunState>(`/api/v1/runs/${encodeURIComponent(id)}`),
    cancelRun: (id) =>
      request<RunState>(`/api/v1/runs/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
      }),
  };
}

export interface PollRunOptions {
  intervalMs?: number;
  signal?: AbortSignal;
  sleep?: (milliseconds: number) => Promise<void>;
  onUpdate?: (state: RunState) => void;
}

/** Опрашивает запуск до терминального статуса; streaming вне MVP. */
export async function pollRun(
  client: Pick<ApiClient, "run">,
  runId: string,
  options: PollRunOptions = {},
): Promise<RunState> {
  const interval = options.intervalMs ?? 500;
  const sleep =
    options.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

  while (true) {
    const state = await client.run(runId);
    options.onUpdate?.(state);
    if (state.status !== "running" || options.signal?.aborted === true) {
      return state;
    }
    await sleep(interval);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
