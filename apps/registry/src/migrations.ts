import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Database } from "./db";

const ADVISORY_LOCK_ID = 7_274_001;

export async function runMigrations(sql: Database, migrationsDir: string): Promise<string[]> {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;

  await sql`SELECT pg_advisory_lock(${ADVISORY_LOCK_ID})`;
  const applied: string[] = [];

  try {
    const entries = (await readdir(migrationsDir))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    const rows = await sql`SELECT version FROM schema_migrations`;
    const done = new Set(rows.map((row: unknown) => (row as { version: string }).version));

    for (const file of entries) {
      if (done.has(file)) {
        continue;
      }
      const text = await Bun.file(join(migrationsDir, file)).text();
      await sql.begin(async (tx) => {
        await tx.unsafe(text);
        await tx`INSERT INTO schema_migrations (version) VALUES (${file})`;
      });
      applied.push(file);
    }
  } finally {
    await sql`SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`;
  }

  return applied;
}
