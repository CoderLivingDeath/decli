import { resolve } from "node:path";
import { normalizePermissions } from "./auth";
import type { StorageConfig } from "./store";

export interface OidcConfig {
  issuer: string;
  clientId: string;
  audience: string;
  permissions: string[];
}

export interface RegistryConfig {
  databaseUrl: string;
  dataDir: string;
  adminToken?: string;
  trustedKeys: Record<string, Uint8Array>;
  port: number;
  maxPackageBytes: number;
  oidc?: OidcConfig;
  storage?: StorageConfig;
}

export interface LoadConfigOptions {
  requireAdminToken?: boolean;
}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`missing required environment variable ${name}`);
  }
  return value;
}

function parseTrustedKeys(raw: string | undefined): Record<string, Uint8Array> {
  if (raw === undefined || raw.trim() === "") {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("DECLI_TRUSTED_KEYS must be a JSON object of keyId to base64 public key");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("DECLI_TRUSTED_KEYS must be a JSON object of keyId to base64 public key");
  }

  const keys: Record<string, Uint8Array> = {};
  for (const [keyId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== "string") {
      throw new Error(`trusted key ${keyId} must be a base64 string`);
    }
    const bytes = Buffer.from(value, "base64");
    if (bytes.byteLength !== 32) {
      throw new Error(`trusted key ${keyId} must decode to 32 bytes`);
    }
    keys[keyId] = new Uint8Array(bytes);
  }
  return keys;
}

function optional(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

export function parseStorage(env: Record<string, string | undefined>): StorageConfig {
  const kind = (optional(env, "DECLI_STORAGE") ?? "local").toLowerCase();
  if (kind === "local") {
    return { kind: "local" };
  }
  if (kind !== "s3") {
    throw new Error("DECLI_STORAGE must be local or s3");
  }

  const bucket = required(env, "DECLI_S3_BUCKET");
  const accessKeyId = optional(env, "DECLI_S3_ACCESS_KEY_ID");
  const secretAccessKey = optional(env, "DECLI_S3_SECRET_ACCESS_KEY");
  if ((accessKeyId === undefined) !== (secretAccessKey === undefined)) {
    throw new Error("DECLI_S3_ACCESS_KEY_ID and DECLI_S3_SECRET_ACCESS_KEY must be set together");
  }

  return {
    kind: "s3",
    bucket,
    endpoint: optional(env, "DECLI_S3_ENDPOINT"),
    region: optional(env, "DECLI_S3_REGION"),
    accessKeyId,
    secretAccessKey,
    sessionToken: optional(env, "DECLI_S3_SESSION_TOKEN"),
  };
}

function parseOidc(env: Record<string, string | undefined>): OidcConfig | undefined {
  const rawIssuer = env.DECLI_OIDC_ISSUER?.trim();
  const rawClientId = env.DECLI_OIDC_CLIENT_ID?.trim();
  const issuer = rawIssuer === "" ? undefined : rawIssuer;
  const clientId = rawClientId === "" ? undefined : rawClientId;
  if (issuer === undefined && clientId === undefined) {
    return undefined;
  }
  if (issuer === undefined || clientId === undefined) {
    throw new Error("DECLI_OIDC_ISSUER and DECLI_OIDC_CLIENT_ID must be set together");
  }

  const rawPermissions = env.DECLI_OIDC_PERMISSIONS?.trim();
  const permissions =
    rawPermissions === undefined || rawPermissions === ""
      ? ["publish"]
      : normalizePermissions(rawPermissions.split(/[\s,]+/).filter((item) => item.length > 0));
  if (permissions === null) {
    throw new Error("DECLI_OIDC_PERMISSIONS must list publish and/or admin");
  }

  return {
    issuer,
    clientId,
    audience: env.DECLI_OIDC_AUDIENCE?.trim() || clientId,
    permissions,
  };
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  options: LoadConfigOptions = {},
): RegistryConfig {
  const databaseUrl = required(env, "DATABASE_URL");
  const dataDir = resolve(env.DECLI_DATA_DIR ?? "./data");
  const adminToken = options.requireAdminToken === false ? env.DECLI_ADMIN_TOKEN : required(env, "DECLI_ADMIN_TOKEN");
  const port = Number(env.PORT ?? "8080");
  const maxPackageBytes = Number(env.DECLI_MAX_PACKAGE_BYTES ?? String(64 * 1024 * 1024));

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535");
  }
  if (!Number.isInteger(maxPackageBytes) || maxPackageBytes <= 0) {
    throw new Error("DECLI_MAX_PACKAGE_BYTES must be a positive integer");
  }

  return {
    databaseUrl,
    dataDir,
    adminToken,
    trustedKeys: parseTrustedKeys(env.DECLI_TRUSTED_KEYS),
    port,
    maxPackageBytes,
    oidc: parseOidc(env),
    storage: parseStorage(env),
  };
}
