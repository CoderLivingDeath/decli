import { randomBytes } from "node:crypto";
import { sha256Hex } from "./crypto";
import type { Database } from "./db";

export interface AuthToken {
  id: string;
  permissions: string[];
}

// The registry only depends on this interface, so another provider (OIDC) can
// replace static tokens without changing the client request format.
export interface AuthProvider {
  authenticate(authorization: string | null): Promise<AuthToken | null>;
}

export const TOKEN_PERMISSIONS = ["publish", "admin"] as const;

export interface TokenSummary {
  id: string;
  name: string;
  permissions: string[];
  groups: string[];
  createdAt: string;
  revokedAt: string | null;
}

export interface GroupSummary {
  name: string;
  permissions: string[];
  createdAt: string;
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

export function normalizeGroupName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const name = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) ? name : null;
}

export function hashToken(token: string): string {
  return sha256Hex(token);
}

const BOOTSTRAP_GROUP = "admins";

export async function bootstrapAdminToken(sql: Database, rawToken: string): Promise<void> {
  const hash = hashToken(rawToken);
  await sql`
    INSERT INTO groups (name)
    VALUES (${BOOTSTRAP_GROUP})
    ON CONFLICT (name) DO NOTHING
  `;
  await sql`
    INSERT INTO group_permissions (group_name, permission)
    VALUES (${BOOTSTRAP_GROUP}, 'publish'), (${BOOTSTRAP_GROUP}, 'admin')
    ON CONFLICT (group_name, permission) DO NOTHING
  `;
  await sql`
    INSERT INTO tokens (name, token_hash, permissions)
    VALUES ('bootstrap-admin', ${hash}, CAST(${JSON.stringify(["publish", "admin"])} AS jsonb))
    ON CONFLICT (token_hash) DO UPDATE
    SET revoked_at = NULL, permissions = EXCLUDED.permissions
  `;
  await sql`
    INSERT INTO token_groups (token_id, group_name)
    SELECT id, ${BOOTSTRAP_GROUP} FROM tokens WHERE token_hash = ${hash}
    ON CONFLICT (token_id, group_name) DO NOTHING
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

function groupsOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  return [];
}

export async function listTokens(sql: Database): Promise<TokenSummary[]> {
  const rows = await sql`
    SELECT id::text AS id, name, permissions, created_at, revoked_at,
      COALESCE(
        (SELECT jsonb_agg(tg.group_name ORDER BY tg.group_name)
         FROM token_groups tg WHERE tg.token_id = tokens.id),
        '[]'::jsonb
      ) AS groups
    FROM tokens
    ORDER BY created_at DESC, id DESC
  `;
  return rows.map((row: unknown) => {
    const record = row as Record<string, unknown>;
    return {
      id: String(record.id),
      name: String(record.name),
      permissions: permissionsOf(record.permissions),
      groups: groupsOf(record.groups),
      createdAt: asIso(record.created_at),
      revokedAt:
        record.revoked_at === null || record.revoked_at === undefined
          ? null
          : asIso(record.revoked_at),
    };
  });
}

async function tokenGroups(sql: Database, id: string): Promise<string[]> {
  const rows = await sql`
    SELECT group_name FROM token_groups WHERE token_id = ${id}::bigint ORDER BY group_name
  `;
  return rows.map((row: unknown) => String((row as { group_name: unknown }).group_name));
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
    groups: await tokenGroups(sql, String(row.id)),
    createdAt: asIso(row.created_at),
    revokedAt: asIso(row.revoked_at),
  };
}

export async function createGroup(
  sql: Database,
  input: { name: string; permissions: string[] },
): Promise<GroupSummary | null> {
  const rows = await sql`
    INSERT INTO groups (name)
    VALUES (${input.name})
    ON CONFLICT (name) DO NOTHING
    RETURNING name, created_at
  `;
  const row = rows[0] as { name?: unknown; created_at?: unknown } | undefined;
  if (row === undefined) {
    return null;
  }
  for (const permission of input.permissions) {
    await sql`
      INSERT INTO group_permissions (group_name, permission)
      VALUES (${input.name}, ${permission})
      ON CONFLICT (group_name, permission) DO NOTHING
    `;
  }
  return {
    name: String(row.name),
    permissions: input.permissions,
    createdAt: asIso(row.created_at),
  };
}

export async function listGroups(sql: Database): Promise<GroupSummary[]> {
  const rows = await sql`
    SELECT g.name, g.created_at,
      COALESCE(
        (SELECT jsonb_agg(gp.permission ORDER BY gp.permission)
         FROM group_permissions gp WHERE gp.group_name = g.name),
        '[]'::jsonb
      ) AS permissions
    FROM groups g
    ORDER BY g.name
  `;
  return rows.map((row: unknown) => {
    const record = row as Record<string, unknown>;
    return {
      name: String(record.name),
      permissions: permissionsOf(record.permissions),
      createdAt: asIso(record.created_at),
    };
  });
}

export async function assignTokenGroup(
  sql: Database,
  tokenId: string,
  group: string,
): Promise<boolean> {
  const tokens = await sql`SELECT 1 FROM tokens WHERE id = ${tokenId}::bigint`;
  const groups = await sql`SELECT 1 FROM groups WHERE name = ${group}`;
  if (tokens.length === 0 || groups.length === 0) {
    return false;
  }
  await sql`
    INSERT INTO token_groups (token_id, group_name)
    VALUES (${tokenId}::bigint, ${group})
    ON CONFLICT (token_id, group_name) DO NOTHING
  `;
  return true;
}

export async function removeTokenGroup(
  sql: Database,
  tokenId: string,
  group: string,
): Promise<boolean> {
  const rows = await sql`
    DELETE FROM token_groups
    WHERE token_id = ${tokenId}::bigint AND group_name = ${group}
    RETURNING token_id
  `;
  return rows.length > 0;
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
    SELECT t.id::text AS id, t.permissions,
      COALESCE(
        (SELECT jsonb_agg(DISTINCT gp.permission)
         FROM token_groups tg
         JOIN group_permissions gp ON gp.group_name = tg.group_name
         WHERE tg.token_id = t.id),
        '[]'::jsonb
      ) AS group_permissions
    FROM tokens t
    WHERE t.token_hash = ${hash} AND t.revoked_at IS NULL
    LIMIT 1
  `;
  const row = rows[0] as
    | { id?: unknown; permissions?: unknown; group_permissions?: unknown }
    | undefined;
  if (row === undefined || typeof row.id !== "string") {
    return null;
  }
  return {
    id: row.id,
    permissions: [
      ...new Set([...permissionsOf(row.permissions), ...permissionsOf(row.group_permissions)]),
    ],
  };
}

export function createTokenProvider(sql: Database): AuthProvider {
  return {
    authenticate: (authorization) => authenticate(sql, authorization),
  };
}

export function hasPermission(token: AuthToken, permission: string): boolean {
  return token.permissions.includes(permission);
}
