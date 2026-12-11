import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRegistryHandler } from "../src/app";
import { createDb, migrationsCurrent, type Database } from "../src/db";
import { runMigrations } from "../src/migrations";
import {
  bootstrapAdminToken,
  authenticate,
  hashToken,
  hasPermission,
  listGroups,
  listTokens,
} from "../src/auth";
import {
  getArchivePath,
  getPackage,
  getVersion,
  listAudit,
  listPackages,
  recordDeletionAttempt,
  setPackageVisibility,
  setVersionHidden,
} from "../src/catalog";
import { publishPackage } from "../src/publish";
import type { RegistryConfig } from "../src/config";
import { createSignedPackage } from "./fixtures";
import { startS3Stub } from "./s3-stub";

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

  function configWith(
    ...fixtures: Awaited<ReturnType<typeof createSignedPackage>>[]
  ): RegistryConfig {
    return {
      ...config,
      trustedKeys: Object.fromEntries(fixtures.map((fixture) => [fixture.keyId, fixture.publicKey])),
    };
  }

  beforeEach(async () => {
    await sql`TRUNCATE audit_log, versions, packages, tokens, groups RESTART IDENTITY CASCADE`;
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

  test("stores S3 archives and downloads identical bytes", async () => {
    const stub = startS3Stub();
    try {
      const fixture = await createSignedPackage({
        keyId: "s3-key",
        name: "s3pkg",
        version: "1.0.0",
      });
      const s3Config: RegistryConfig = {
        ...configFor(fixture),
        storage: {
          kind: "s3",
          bucket: stub.bucket,
          endpoint: stub.endpoint,
          region: "us-east-1",
          accessKeyId: "test-id",
          secretAccessKey: "test-secret",
        },
      };

      await publishPackage(sql, s3Config, fixture.bytes);
      const stored = await getArchivePath(sql, "s3pkg", "1.0.0");
      expect(stored?.path).toBe(`s3://${stub.bucket}/blobs/${fixture.digest}.tar.gz`);
      expect(stub.objects.get(`blobs/${fixture.digest}.tar.gz`)).toEqual(fixture.bytes);

      const handler = createRegistryHandler({ sql, config: s3Config });
      const response = await handler(
        new Request("http://registry/v1/packages/s3pkg/1.0.0/download"),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/gzip");
      expect(response.headers.get("x-decli-digest")).toBe(fixture.digest);
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...fixture.bytes]);
    } finally {
      stub.stop();
    }
  });

  test("serves existing local archives after switching to S3", async () => {
    const fixture = await createSignedPackage({
      keyId: "legacy-key",
      name: "legacy",
      version: "1.0.0",
    });
    await publishPackage(sql, configFor(fixture), fixture.bytes);

    const stub = startS3Stub();
    try {
      const handler = createRegistryHandler({
        sql,
        config: {
          ...configFor(fixture),
          storage: {
            kind: "s3",
            bucket: stub.bucket,
            endpoint: stub.endpoint,
            region: "us-east-1",
            accessKeyId: "test-id",
            secretAccessKey: "test-secret",
          },
        },
      });
      const response = await handler(
        new Request("http://registry/v1/packages/legacy/1.0.0/download"),
      );
      expect(response.status).toBe(200);
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...fixture.bytes]);
    } finally {
      stub.stop();
    }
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

  test("latest skips prerelease and hidden versions", async () => {
    const stable = await createSignedPackage({
      keyId: "stable-key",
      name: "infra",
      version: "1.1.0",
    });
    const newer = await createSignedPackage({
      keyId: "newer-key",
      name: "infra",
      version: "1.2.0",
    });
    const prerelease = await createSignedPackage({
      keyId: "prerelease-key",
      name: "infra",
      version: "2.0.0-beta.1",
    });
    const trusted = configWith(stable, newer, prerelease);
    await publishPackage(sql, trusted, stable.bytes);
    await publishPackage(sql, trusted, newer.bytes);
    await publishPackage(sql, trusted, prerelease.bytes);

    expect((await listPackages(sql, "infra"))[0]?.latestVersion).toBe("1.2.0");
    expect((await listPackages(sql, "infra"))[0]?.latestBeta).toBe("2.0.0-beta.1");
    expect(
      (await getPackage(sql, "infra"))?.versions.find(
        (entry) => entry.version === "2.0.0-beta.1",
      )?.channel,
    ).toBe("beta");
    expect((await getVersion(sql, "infra", "1.2.0"))?.channel).toBe("stable");

    expect(await setVersionHidden(sql, "infra", "1.2.0", true, "1")).toBe(true);
    expect((await listPackages(sql, "infra"))[0]?.latestVersion).toBe("1.1.0");
    expect((await getPackage(sql, "infra"))?.versions.map((entry) => entry.version)).toEqual([
      "2.0.0-beta.1",
      "1.1.0",
    ]);

    expect((await getVersion(sql, "infra", "1.2.0"))?.hidden).toBe(true);
    expect(await getArchivePath(sql, "infra", "1.2.0")).not.toBeNull();
  });

  test("internal packages are hidden from anonymous discovery", async () => {
    const fixture = await createSignedPackage({ name: "secret", version: "1.0.0" });
    await publishPackage(sql, configFor(fixture), fixture.bytes);

    expect(await setPackageVisibility(sql, "secret", "internal", "1")).toBe(true);
    expect(await listPackages(sql, "")).toHaveLength(0);
    expect(await listPackages(sql, "", { includeInternal: true })).toHaveLength(1);
    expect(await getPackage(sql, "secret")).toBeNull();
    expect((await getPackage(sql, "secret", { includeInternal: true }))?.visibility).toBe(
      "internal",
    );

    expect(await setPackageVisibility(sql, "secret", "public", "1")).toBe(true);
    expect(await listPackages(sql, "")).toHaveLength(1);

    const audit = await sql`
      SELECT action, package_name, version
      FROM audit_log
      ORDER BY id
    `;
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ action: "visibility:internal", package_name: "secret" });
    expect(audit[1]).toMatchObject({ action: "visibility:public", package_name: "secret" });
  });

  test("records hiding and deletion attempts in the audit log", async () => {
    const fixture = await createSignedPackage({ name: "infra", version: "1.0.0" });
    await publishPackage(sql, configFor(fixture), fixture.bytes);

    expect(await setVersionHidden(sql, "infra", "1.0.0", true, "1")).toBe(true);
    expect(await setVersionHidden(sql, "infra", "1.0.0", false, "1")).toBe(true);
    await recordDeletionAttempt(sql, "infra", "1.0.0", "1");

    const audit = await sql`
      SELECT action, package_name, version
      FROM audit_log
      ORDER BY id
    `;
    expect(audit.map((row: unknown) => (row as { action: string }).action)).toEqual([
      "hide",
      "unhide",
      "delete",
    ]);

    const entries = await listAudit(sql, { packageName: "infra" });
    expect(entries.map((entry) => entry.action)).toEqual(["delete", "unhide", "hide"]);
    expect(entries[0]).toMatchObject({
      actor: "bootstrap-admin",
      packageName: "infra",
      version: "1.0.0",
    });
    expect(await listAudit(sql, { packageName: "other" })).toHaveLength(0);

    expect(await getPackage(sql, "infra")).not.toBeNull();
  });

  test("issues, lists and revokes API tokens", async () => {
    const handler = createRegistryHandler({ sql, config });

    const issued = await handler(
      new Request("http://registry/v1/tokens", {
        method: "POST",
        headers: { authorization: "Bearer admin-token", "content-type": "application/json" },
        body: JSON.stringify({ name: "ci", permissions: ["publish"] }),
      }),
    );
    expect(issued.status).toBe(201);
    const created = (await issued.json()) as {
      id: string;
      token: string;
      permissions: string[];
    };
    expect(created.permissions).toEqual(["publish"]);
    expect(created.token.length).toBeGreaterThan(20);

    const stored = (await sql`
      SELECT token_hash FROM tokens WHERE id = ${created.id}::bigint
    `) as { token_hash: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).toBe(hashToken(created.token));
    expect(stored[0]!.token_hash).not.toBe(created.token);

    const list = await handler(
      new Request("http://registry/v1/tokens", {
        headers: { authorization: "Bearer admin-token" },
      }),
    );
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { tokens: unknown[] };
    expect(listed.tokens).toHaveLength(2);
    const serialized = JSON.stringify(listed);
    expect(serialized).not.toContain(created.token);
    expect(serialized).not.toContain(hashToken(created.token));

    const revoked = await handler(
      new Request(`http://registry/v1/tokens/${created.id}/revoke`, {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
      }),
    );
    expect(revoked.status).toBe(200);

    expect(await authenticate(sql, `Bearer ${created.token}`)).toBeNull();
    const afterRevoke = await handler(
      new Request("http://registry/v1/tokens", {
        headers: { authorization: `Bearer ${created.token}` },
      }),
    );
    expect(afterRevoke.status).toBe(401);
  });

  test("rejects token administration without admin permission", async () => {
    await sql`
      INSERT INTO tokens (name, token_hash, permissions)
      VALUES ('reader', ${hashToken("reader-token")}, CAST('[]' AS jsonb))
    `;
    const handler = createRegistryHandler({ sql, config });

    const asReader = [
      new Request("http://registry/v1/tokens", {
        headers: { authorization: "Bearer reader-token" },
      }),
      new Request("http://registry/v1/tokens", {
        method: "POST",
        headers: { authorization: "Bearer reader-token", "content-type": "application/json" },
        body: JSON.stringify({ name: "x", permissions: ["publish"] }),
      }),
      new Request("http://registry/v1/tokens/1/revoke", {
        method: "POST",
        headers: { authorization: "Bearer reader-token" },
      }),
    ];
    for (const request of asReader) {
      expect((await handler(request)).status).toBe(403);
    }

    expect((await handler(new Request("http://registry/v1/tokens"))).status).toBe(401);
    expect((await listTokens(sql)).map((token) => token.name).sort()).toEqual([
      "bootstrap-admin",
      "reader",
    ]);
  });

  test("bootstrap assigns the admins group idempotently", async () => {
    await bootstrapAdminToken(sql, "admin-token");
    const admins = (await listGroups(sql)).find((group) => group.name === "admins");
    expect(admins?.permissions).toEqual(["admin", "publish"]);

    const assignments = await sql`
      SELECT COUNT(*)::int AS count
      FROM token_groups tg
      JOIN tokens t ON t.id = tg.token_id
      WHERE t.token_hash = ${hashToken("admin-token")} AND tg.group_name = 'admins'
    `;
    expect((assignments[0] as { count: number }).count).toBe(1);
  });

  test("creates groups and resolves effective permissions from groups", async () => {
    const handler = createRegistryHandler({ sql, config });
    const create = () =>
      handler(
        new Request("http://registry/v1/groups", {
          method: "POST",
          headers: {
            authorization: "Bearer admin-token",
            "content-type": "application/json",
          },
          body: JSON.stringify({ name: "publishers", permissions: ["publish"] }),
        }),
      );

    const created = await create();
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      name: "publishers",
      permissions: ["publish"],
    });
    expect((await create()).status).toBe(409);

    const listed = await handler(
      new Request("http://registry/v1/groups", {
        headers: { authorization: "Bearer admin-token" },
      }),
    );
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { groups: unknown[] }).groups).toHaveLength(2);

    const tokenRows = (await sql`
      INSERT INTO tokens (name, token_hash, permissions)
      VALUES ('group-only', ${hashToken("group-token")}, CAST('[]' AS jsonb))
      RETURNING id::text AS id
    `) as { id: string }[];
    const tokenId = tokenRows[0]!.id;

    const assigned = await handler(
      new Request(`http://registry/v1/tokens/${tokenId}/groups`, {
        method: "POST",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ group: "publishers" }),
      }),
    );
    expect(assigned.status).toBe(200);

    const effective = await authenticate(sql, "Bearer group-token");
    expect(hasPermission(effective!, "publish")).toBe(true);
    expect(hasPermission(effective!, "admin")).toBe(false);
    expect((await listTokens(sql)).find((entry) => entry.name === "group-only")?.groups).toEqual([
      "publishers",
    ]);

    const removed = await handler(
      new Request(`http://registry/v1/tokens/${tokenId}/groups/publishers/remove`, {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
      }),
    );
    expect(removed.status).toBe(200);
    expect(hasPermission((await authenticate(sql, "Bearer group-token"))!, "publish")).toBe(
      false,
    );

    await handler(
      new Request(`http://registry/v1/tokens/${tokenId}/revoke`, {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
      }),
    );
    expect(await authenticate(sql, "Bearer group-token")).toBeNull();
  });

  test("rejects group management without admin permission", async () => {
    await sql`
      INSERT INTO tokens (name, token_hash, permissions)
      VALUES ('reader', ${hashToken("reader-token")}, CAST('[]' AS jsonb))
    `;
    const handler = createRegistryHandler({ sql, config });
    const requests = [
      new Request("http://registry/v1/groups", {
        headers: { authorization: "Bearer reader-token" },
      }),
      new Request("http://registry/v1/groups", {
        method: "POST",
        headers: {
          authorization: "Bearer reader-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "x", permissions: ["publish"] }),
      }),
      new Request("http://registry/v1/tokens/1/groups", {
        method: "POST",
        headers: {
          authorization: "Bearer reader-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ group: "admins" }),
      }),
      new Request("http://registry/v1/tokens/1/groups/admins/remove", {
        method: "POST",
        headers: { authorization: "Bearer reader-token" },
      }),
    ];
    for (const request of requests) {
      expect((await handler(request)).status).toBe(403);
    }
    expect((await handler(new Request("http://registry/v1/groups"))).status).toBe(401);

    const login = await handler(
      new Request("http://registry/ui/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: "reader-token" }),
      }),
    );
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(
      (await handler(new Request("http://registry/ui/groups", { headers: { cookie } }))).status,
    ).toBe(403);
    expect(
      (
        await handler(
          new Request("http://registry/ui/groups/assign", {
            method: "POST",
            headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: "1", group: "admins" }),
          }),
        )
      ).status,
    ).toBe(403);
    expect((await listGroups(sql)).map((group) => group.name)).toEqual(["admins"]);
  });

  test("issues and revokes tokens in the web UI", async () => {
    const handler = createRegistryHandler({ sql, config });
    const login = await handler(
      new Request("http://registry/ui/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: "admin-token", next: "/ui/tokens" }),
      }),
    );
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";

    const page = await handler(new Request("http://registry/ui/tokens", { headers: { cookie } }));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Issue token");

    const form = new URLSearchParams({ name: "ops" });
    form.append("permissions", "publish");
    form.append("permissions", "admin");
    const issued = await handler(
      new Request("http://registry/ui/tokens", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: form,
      }),
    );
    expect(issued.status).toBe(200);
    const raw = /decli_[A-Za-z0-9_-]+/.exec(await issued.text())?.[0];
    expect(raw).toBeDefined();
    expect(await authenticate(sql, `Bearer ${raw}`)).not.toBeNull();

    const rows = (await sql`
      SELECT id::text AS id FROM tokens WHERE token_hash = ${hashToken(raw!)}
    `) as { id: string }[];
    const revoke = await handler(
      new Request(`http://registry/ui/tokens/${rows[0]!.id}/revoke`, {
        method: "POST",
        headers: { cookie },
      }),
    );
    expect(revoke.status).toBe(303);
    expect(await authenticate(sql, `Bearer ${raw}`)).toBeNull();

    await sql`
      INSERT INTO tokens (name, token_hash, permissions)
      VALUES ('reader', ${hashToken("reader-token")}, CAST('[]' AS jsonb))
    `;
    const readerLogin = await handler(
      new Request("http://registry/ui/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: "reader-token" }),
      }),
    );
    const readerCookie = readerLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(
      (
        await handler(
          new Request("http://registry/ui/tokens", { headers: { cookie: readerCookie } }),
        )
      ).status,
    ).toBe(403);
  });

  test("serves catalogue, login, publish and admin routes", async () => {
    const first = await createSignedPackage({
      keyId: "web-first",
      name: "web",
      version: "1.0.0",
    });
    const trusted = configFor(first);
    const handler = createRegistryHandler({ sql, config: trusted });

    const published = await handler(
      new Request("http://registry/v1/packages", {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: first.bytes,
      }),
    );
    expect(published.status).toBe(201);

    const catalogue = await handler(new Request("http://registry/ui"));
    const catalogueHtml = await catalogue.text();
    expect(catalogueHtml).toContain("web");
    expect(catalogueHtml).toContain("1.0.0");

    const login = await handler(
      new Request("http://registry/ui/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: "admin-token", next: "/ui/publish" }),
      }),
    );
    expect(login.status).toBe(303);
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toContain("decli_registry_token=");

    const anonymousPublish = await handler(
      new Request("http://registry/ui/publish", { method: "POST", body: new FormData() }),
    );
    expect(anonymousPublish.status).toBe(401);

    await sql`
      INSERT INTO tokens (name, token_hash, permissions)
      VALUES ('reader', ${hashToken("reader-token")}, CAST('[]' AS jsonb))
    `;
    const readerLogin = await handler(
      new Request("http://registry/ui/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: "reader-token" }),
      }),
    );
    const readerCookie = readerLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const forbidden = await handler(
      new Request("http://registry/ui/packages/web/visibility", {
        method: "POST",
        headers: { cookie: readerCookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ visibility: "internal" }),
      }),
    );
    expect(forbidden.status).toBe(403);
    expect((await getPackage(sql, "web"))?.visibility).toBe("public");

    const second = await createSignedPackage({
      keyId: "web-second",
      name: "web",
      version: "1.1.0",
    });
    const uiHandler = createRegistryHandler({
      sql,
      config: {
        ...trusted,
        trustedKeys: {
          ...trusted.trustedKeys,
          [second.keyId]: second.publicKey,
        },
      },
    });
    const upload = new FormData();
    upload.append("archive", new File([second.bytes], "web.tar.gz", { type: "application/gzip" }));
    const uiPublish = await uiHandler(
      new Request("http://registry/ui/publish", {
        method: "POST",
        headers: { cookie },
        body: upload,
      }),
    );
    expect(uiPublish.status).toBe(303);
    expect(uiPublish.headers.get("location")).toContain("/ui/packages/web");

    const visibility = await uiHandler(
      new Request("http://registry/ui/packages/web/visibility", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ visibility: "internal" }),
      }),
    );
    expect(visibility.status).toBe(303);

    const anonymousApi = await uiHandler(new Request("http://registry/v1/packages"));
    const anonymousBody = (await anonymousApi.json()) as { packages: unknown[] };
    expect(anonymousBody.packages).toHaveLength(0);
    expect((await uiHandler(new Request("http://registry/v1/packages/web"))).status).toBe(404);

    const authenticatedApi = await uiHandler(
      new Request("http://registry/v1/packages", {
        headers: { authorization: "Bearer admin-token" },
      }),
    );
    const authenticatedBody = (await authenticatedApi.json()) as { packages: unknown[] };
    expect(authenticatedBody.packages).toHaveLength(1);

    const hide = await uiHandler(
      new Request("http://registry/ui/packages/web/1.1.0/hide", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ hidden: "true" }),
      }),
    );
    expect(hide.status).toBe(303);

    const details = await getPackage(sql, "web", { includeInternal: true });
    expect(details?.versions.map((entry) => entry.version)).toEqual(["1.0.0"]);
    expect(await getVersion(sql, "web", "1.1.0", { includeInternal: true })).not.toBeNull();

    const deletion = await uiHandler(
      new Request("http://registry/ui/packages/web/1.1.0/delete", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(),
      }),
    );
    expect(deletion.status).toBe(409);
    expect(await deletion.text()).toContain("cannot be deleted");

    const audit = await sql`SELECT action FROM audit_log WHERE action = 'delete'`;
    expect(audit).toHaveLength(1);

    const auditPage = await uiHandler(
      new Request("http://registry/ui/audit", { headers: { cookie } }),
    );
    expect(auditPage.status).toBe(200);
    const auditHtml = await auditPage.text();
    expect(auditHtml).toContain("Audit log");
    expect(auditHtml).toContain("hide");
    expect(auditHtml).toContain("delete");

    const filteredAudit = await uiHandler(
      new Request("http://registry/ui/audit?package=web", { headers: { cookie } }),
    );
    expect(filteredAudit.status).toBe(200);
    expect(await filteredAudit.text()).toContain("web");

    expect(
      (await uiHandler(new Request("http://registry/ui/audit", { headers: { cookie: readerCookie } })))
        .status,
    ).toBe(403);
    expect((await uiHandler(new Request("http://registry/ui/audit"))).status).toBe(303);
  });
});
