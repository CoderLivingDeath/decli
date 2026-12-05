import { join } from "node:path";
import { loadConfig } from "./config";
import { createDb } from "./db";
import { runMigrations } from "./migrations";

const config = loadConfig(process.env, { requireAdminToken: false });
const sql = createDb(config.databaseUrl);

try {
  const applied = await runMigrations(sql, join(import.meta.dir, "..", "migrations"));
  console.log(applied.length === 0 ? "no pending migrations" : `applied ${applied.join(", ")}`);
  await sql.close();
} catch (error) {
  console.error("migration failed", error);
  await sql.close();
  process.exit(1);
}
