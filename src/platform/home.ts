import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface Credentials {
  registries: Record<string, { token: string }>;
}

export function decliHome(env: Record<string, string | undefined> = process.env): string {
  const configured = env.DECLI_HOME;
  return configured === undefined || configured.trim() === ""
    ? join(homedir(), ".decli")
    : resolve(configured);
}

export function normalizeRegistry(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function registryUrl(
  explicit: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  return normalizeRegistry(explicit ?? env.DECLI_REGISTRY ?? "http://127.0.0.1:8080");
}

export async function readCredentials(home: string): Promise<Credentials> {
  try {
    const parsed = (await Bun.file(join(home, "credentials.json")).json()) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { registries: {} };
    }
    const registries = (parsed as { registries?: unknown }).registries;
    if (registries === null || typeof registries !== "object" || Array.isArray(registries)) {
      return { registries: {} };
    }
    const result: Credentials = { registries: {} };
    for (const [url, value] of Object.entries(registries as Record<string, unknown>)) {
      if (
        value !== null &&
        typeof value === "object" &&
        typeof (value as { token?: unknown }).token === "string"
      ) {
        result.registries[normalizeRegistry(url)] = { token: (value as { token: string }).token };
      }
    }
    return result;
  } catch {
    return { registries: {} };
  }
}

export async function writeCredentials(home: string, credentials: Credentials): Promise<void> {
  await mkdir(home, { recursive: true });
  await Bun.write(join(home, "credentials.json"), `${JSON.stringify(credentials, null, 2)}\n`);
}

export async function storedToken(home: string, registry: string): Promise<string | undefined> {
  const credentials = await readCredentials(home);
  return credentials.registries[normalizeRegistry(registry)]?.token;
}

export async function storeToken(home: string, registry: string, token: string): Promise<void> {
  const credentials = await readCredentials(home);
  credentials.registries[normalizeRegistry(registry)] = { token };
  await writeCredentials(home, credentials);
}

export async function removeToken(home: string, registry: string): Promise<boolean> {
  const credentials = await readCredentials(home);
  const url = normalizeRegistry(registry);
  if (credentials.registries[url] === undefined) {
    return false;
  }
  delete credentials.registries[url];
  await writeCredentials(home, credentials);
  return true;
}
