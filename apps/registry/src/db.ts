import { SQL } from "bun";

export type Database = SQL;

export function createDb(databaseUrl: string): Database {
  return new SQL({
    url: databaseUrl,
    max: 10,
    idleTimeout: 30,
    connectionTimeout: 10,
  });
}

export async function checkDatabase(sql: Database): Promise<void> {
  await sql`SELECT 1`;
}

export async function migrationsCurrent(sql: Database): Promise<boolean> {
  try {
    const rows = await sql`SELECT COUNT(*)::int AS count FROM schema_migrations`;
    const count = (rows[0] as { count?: unknown } | undefined)?.count;
    return typeof count === "number" && count >= 0;
  } catch {
    return false;
  }
}
