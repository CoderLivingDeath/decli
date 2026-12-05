import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createDb, migrationsCurrent, type Database } from "../src/db";
import { runMigrations } from "../src/migrations";
import { bootstrapAdminToken, authenticate, hashToken, hasPermission } from "../src/auth";
import { getPackage, getVersion, listPackages, getArchivePath } from "../src/catalog";
import { publishPackage } from "../src/publish";
import type { RegistryConfig } from "../src/config";
import { createSignedPackage } from "./fixtures";

const databaseUrl = process.env.DATABASE_URL;
const describeDb = databaseUrl === undefined ? describe.skip : describe;

describeDb("registry with PostgreSQL", () => {
  let sql: Database;
  let config: RegistryConfig;
  let dataDir: string;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "decli-registry-"));
    sql = createDb(databaseUrl!);
    await runMigrations(sql, join(import.meta.dir, "..", "migrations"));

    config = {
      databaseUrl: databaseUrl!,
      dataDir,
      adminToken: "admin-token",
      trustedKeys: {},
      port: 0,
      maxPackageBytes: 1024 * 1024,
    };
  });

  function configFor(fixture: Awaited<ReturnType<typeof createSignedPackage>>): RegistryConfig {
    return { ...config, trustedKeys: { [fixture.keyId]: fixture.publicKey } };
  }

  beforeEach(async () => {
    await sql`TRUNCATE versions, packages, tokens RESTART IDENTITY CASCADE`;
    await bootstrapAdminToken(sql, "admin-token");
  });

  afterAll(async () => {
    await sql.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  test("publishes and lists a package", async () => {
    const fixture = await createSignedPackage({ name: "infra", version: "1.2.0" });
    const published = await publishPackage(sql, configFor(fixture), fixture.bytes);

    expect(published.name).toBe("infra");
    expect(published.version).toBe("1.2.0");
    expect(published.digest).toBe(fixture.digest);

    const packages = await listPackages(sql, "");
    expect(packages).toHaveLength(1);
    expect(packages[0]?.name).toBe("infra");
    expect(packages[0]?.latestVersion).toBe("1.2.0");

    const details = await getPackage(sql, "infra");
    expect(details?.versions[0]?.digest).toBe(fixture.digest);
    expect(details?.versions[0]?.signed).toBe(true);

    const version = await getVersion(sql, "infra", "1.2.0");
    expect(version?.revision).toBe(fixture.digest);

    const archive = await getArchivePath(sql, "infra", "1.2.0");
    expect(archive?.digest).toBe(fixture.digest);
    expect(await Bun.file(archive!.path).exists()).toBe(true);
  });

  test("searches by substring", async () => {
    const fixture = await createSignedPackage({ name: "infra", version: "1.0.0" });
    await publishPackage(sql, configFor(fixture), fixture.bytes);

    expect(await listPackages(sql, "inf")).toHaveLength(1);
    expect(await listPackages(sql, "zzz")).toHaveLength(0);
  });

  test("rejects a duplicate version", async () => {
    const fixture = await createSignedPackage({ name: "infra", version: "1.0.0" });
    await publishPackage(sql, configFor(fixture), fixture.bytes);

    try {
      await publishPackage(sql, configFor(fixture), fixture.bytes);
      throw new Error("expected duplicate rejection");
    } catch (error) {
      expect((error as { status?: number }).status).toBe(409);
    }
  });

  test("allows exactly one concurrent publication of a version", async () => {
    const fixture = await createSignedPackage({ name: "infra", version: "1.0.0" });
    const results = await Promise.allSettled([
      publishPackage(sql, configFor(fixture), fixture.bytes),
      publishPackage(sql, configFor(fixture), fixture.bytes),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);
    expect(await listPackages(sql, "infra")).toHaveLength(1);
  });

  test("does not expose a package when verification fails", async () => {
    const fixture = await createSignedPackage({ name: "infra", version: "1.0.0" });
    try {
      await publishPackage(sql, { ...config, trustedKeys: {} }, fixture.bytes);
      throw new Error("expected verification failure");
    } catch (error) {
      expect((error as { status?: number }).status).toBe(422);
    }
    expect(await listPackages(sql, "infra")).toHaveLength(0);
  });

  test("returns null for unknown packages and versions", async () => {
    expect(await getPackage(sql, "missing")).toBeNull();
    expect(await getVersion(sql, "missing", "1.0.0")).toBeNull();
  });

  test("authenticates tokens and checks permissions", async () => {
    const admin = await authenticate(sql, "Bearer admin-token");
    expect(admin).not.toBeNull();
    expect(hasPermission(admin!, "publish")).toBe(true);

    expect(await authenticate(sql, null)).toBeNull();
    expect(await authenticate(sql, "Bearer wrong")).toBeNull();

    await sql`
      INSERT INTO tokens (name, token_hash, permissions)
      VALUES ('reader', ${hashToken("reader-token")}, CAST('[]' AS jsonb))
    `;
    const reader = await authenticate(sql, "Bearer reader-token");
    expect(reader).not.toBeNull();
    expect(hasPermission(reader!, "publish")).toBe(false);
  });

  test("reports migrations as current", async () => {
    expect(await migrationsCurrent(sql)).toBe(true);
  });
});
