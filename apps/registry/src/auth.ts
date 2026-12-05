import { sha256Hex } from "./crypto";
import type { Database } from "./db";

export interface AuthToken {
  id: string;
  permissions: string[];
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
