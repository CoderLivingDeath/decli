import { randomBytes } from "node:crypto";
import { sha256Hex } from "./crypto";
import type { Database } from "./db";

export interface AuthToken {
  id: string;
  permissions: string[];
}

export const TOKEN_PERMISSIONS = ["publish", "admin"] as const;

export interface TokenSummary {
  id: string;
  name: string;
  permissions: string[];
  createdAt: string;
  revokedAt: string | null;
}

export interface IssuedToken {
  id: string;
  name: string;
  permissions: string[];
  token: string;
  createdAt: string;
}

function permissionsOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asIso(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

export function normalizePermissions(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const permissions: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !(TOKEN_PERMISSIONS as readonly string[]).includes(item)) {
      return null;
    }
    if (!permissions.includes(item)) {
      permissions.push(item);
    }
  }
  return permissions;
}

export function hashToken(token: string): string {
  return sha256Hex(token);
}

export async function bootstrapAdminToken(sql: Database, rawToken: string): Promise<void> {
  const hash = hashToken(rawToken);
  await sql`
    INSERT INTO tokens (name, token_hash, permissions)
    VALUES ('bootstrap-admin', ${hash}, CAST(${JSON.stringify(["publish", "admin"])} AS jsonb))
    ON CONFLICT (token_hash) DO UPDATE
    SET revoked_at = NULL, permissions = EXCLUDED.permissions
  `;
}

export async function issueToken(
  sql: Database,
  input: { name: string; permissions: string[] },
): Promise<IssuedToken> {
  const token = `decli_${randomBytes(32).toString("base64url")}`;
  const rows = await sql`
    INSERT INTO tokens (name, token_hash, permissions)
    VALUES (${input.name}, ${hashToken(token)}, CAST(${JSON.stringify(input.permissions)} AS jsonb))
    RETURNING id::text AS id, name, permissions, created_at
  `;
  const row = rows[0] as Record<string, unknown>;
  return {
    id: String(row.id),
    name: String(row.name),
    permissions: permissionsOf(row.permissions),
    token,
    createdAt: asIso(row.created_at),
  };
}

export async function listTokens(sql: Database): Promise<TokenSummary[]> {
  const rows = await sql`
    SELECT id::text AS id, name, permissions, created_at, revoked_at
    FROM tokens
    ORDER BY created_at DESC, id DESC
  `;
  return rows.map((row: unknown) => {
    const record = row as Record<string, unknown>;
    return {
      id: String(record.id),
      name: String(record.name),
      permissions: permissionsOf(record.permissions),
      createdAt: asIso(record.created_at),
      revokedAt:
        record.revoked_at === null || record.revoked_at === undefined
          ? null
          : asIso(record.revoked_at),
    };
  });
}

export async function revokeToken(sql: Database, id: string): Promise<TokenSummary | null> {
  const rows = await sql`
    UPDATE tokens
    SET revoked_at = COALESCE(revoked_at, now())
    WHERE id = ${id}::bigint
    RETURNING id::text AS id, name, permissions, created_at, revoked_at
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  if (row === undefined) {
    return null;
  }
  return {
    id: String(row.id),
    name: String(row.name),
    permissions: permissionsOf(row.permissions),
    createdAt: asIso(row.created_at),
    revokedAt: asIso(row.revoked_at),
  };
}

export async function authenticate(
  sql: Database,
  authorization: string | null,
): Promise<AuthToken | null> {
  if (authorization === null) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (match === null) {
    return null;
  }

  const hash = hashToken(match[1]!);
  const rows = await sql`
    SELECT id::text AS id, permissions
    FROM tokens
    WHERE token_hash = ${hash} AND revoked_at IS NULL
    LIMIT 1
  `;
  const row = rows[0] as { id?: unknown; permissions?: unknown } | undefined;
  if (row === undefined || typeof row.id !== "string") {
    return null;
  }
  return { id: row.id, permissions: permissionsOf(row.permissions) };
}

export function hasPermission(token: AuthToken, permission: string): boolean {
  return token.permissions.includes(permission);
}
