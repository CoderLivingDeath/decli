import { createRegistryHandler } from "./app";
import { bootstrapAdminToken } from "./auth";
import { loadConfig } from "./config";
import { createDb } from "./db";

const config = loadConfig(process.env, { requireAdminToken: true });
const sql = createDb(config.databaseUrl);
await bootstrapAdminToken(sql, config.adminToken!);

const handler = createRegistryHandler({ sql, config });

const server = Bun.serve({
  port: config.port,
  maxRequestBodySize: config.maxPackageBytes,
  fetch: handler,
});

console.log(`decli registry listening on ${server.url}`);

function shutdown(): void {
  server.stop(true);
  void sql.close();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
