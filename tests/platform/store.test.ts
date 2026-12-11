import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import {
  sha256Hex,
  type PackageManifest,
  type VerifiedArchive,
} from "../../apps/client/src/platform/package-format";
import {
  blobPath,
  closeStore,
  gcStore,
  installArchive,
  listInstallFiles,
  listInstalls,
  openStore,
  removeInstall,
  verifyInstall,
} from "../../apps/client/src/platform/store";

const directories: string[] = [];
const stores: Database[] = [];

async function makeHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-store-"));
  directories.push(dir);
  return dir;
}

function open(home: string): Database {
  const db = openStore(home);
  stores.push(db);
  return db;
}

function makeVerified(
  name: string,
  version: string,
  files: Record<string, string>,
  options: { entry?: string; revision?: string } = {},
): VerifiedArchive {
  const manifestFiles = Object.entries(files).map(([path, text]) => {
    const bytes = new TextEncoder().encode(text);
    return { path, size: bytes.byteLength, sha256: sha256Hex(bytes) };
  });
  const manifest: PackageManifest = {
    manifestVersion: 1,
    name,
    version,
    revision: options.revision ?? version,
    specVersion: 1,
    decliEngine: ">=0.1.0",
    entry: options.entry ?? "decli.json",
    files: manifestFiles,
    signatures: [{ keyId: "test", algorithm: "ed25519", value: "sig" }],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const entries = new Map<string, File>();
  for (const [path, text] of Object.entries(files)) {
    entries.set(path, new File([text], path));
  }
  return { manifest, digest: sha256Hex(JSON.stringify(manifest)), files: entries };
}

async function blobNames(home: string): Promise<string[]> {
  return (await readdir(join(home, "blobs"))).sort();
}

afterEach(async () => {
  for (const db of stores.splice(0)) {
    db.close();
  }
  for (const dir of directories.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("content-addressed store", () => {
  test("two revisions share one blob and list survives reopen", async () => {
    const home = await makeHome();
    const db = open(home);
    await installArchive(
      db,
      home,
      makeVerified("demo", "1.0.0", { "decli.json": '{"v":1}', "shared.txt": "same" }),
    );
    await installArchive(
      db,
      home,
      makeVerified("demo", "2.0.0", { "decli.json": '{"v":2}', "shared.txt": "same" }),
    );

    const installs = listInstalls(db);
    expect(installs.map((record) => record.version)).toEqual(["1.0.0", "2.0.0"]);
    const shared = listInstallFiles(db, installs[0]!).find(
      (file) => file.relativePath === "shared.txt",
    )!;
    const alsoShared = listInstallFiles(db, installs[1]!).find(
      (file) => file.relativePath === "shared.txt",
    )!;
    expect(alsoShared.digest).toBe(shared.digest);
    expect(await Bun.file(blobPath(home, shared.digest)).exists()).toBe(true);
    expect(await blobNames(home)).toHaveLength(3);
    expect(await Bun.file(join(installs[0]!.path, "shared.txt")).text()).toBe("same");

    closeStore(db);
    stores.splice(stores.indexOf(db), 1);
    expect(listInstalls(open(home)).map((record) => record.version)).toEqual(["1.0.0", "2.0.0"]);
  });

  test("repeated install is idempotent", async () => {
    const home = await makeHome();
    const db = open(home);
    const verified = makeVerified("demo", "1.0.0", { "decli.json": "{}" });
    await installArchive(db, home, verified);
    await installArchive(db, home, verified);
    expect(listInstalls(db)).toHaveLength(1);
    expect(await blobNames(home)).toHaveLength(1);
  });

  test("crash before commit leaves no install and gc removes orphan blobs", async () => {
    const home = await makeHome();
    const db = open(home);
    const broken = makeVerified("demo", "1.0.0", { "decli.json": "{}" }, { entry: "missing.json" });

    await expect(installArchive(db, home, broken)).rejects.toThrow("missing after extraction");
    expect(listInstalls(db)).toEqual([]);
    expect(await blobNames(home)).toHaveLength(1);

    expect(await gcStore(db, home)).toBe(1);
    expect(await blobNames(home)).toEqual([]);

    await installArchive(db, home, makeVerified("demo", "1.0.0", { "decli.json": "{}" }));
    expect(listInstalls(db)).toHaveLength(1);
  });

  test("uninstall keeps content shared by another revision and gc removes the rest", async () => {
    const home = await makeHome();
    const db = open(home);
    await installArchive(
      db,
      home,
      makeVerified("demo", "1.0.0", { "decli.json": '{"v":1}', "shared.txt": "same" }),
    );
    const keep = await installArchive(
      db,
      home,
      makeVerified("demo", "2.0.0", { "decli.json": '{"v":2}', "shared.txt": "same" }),
    );
    const sharedDigest = sha256Hex("same");
    const firstOnly = listInstallFiles(db, listInstalls(db)[0]!).find(
      (file) => file.relativePath === "decli.json",
    )!;

    await removeInstall(db, home, "demo@1.0.0");
    expect(await Bun.file(blobPath(home, sharedDigest)).exists()).toBe(true);
    expect(await Bun.file(blobPath(home, firstOnly.digest)).exists()).toBe(false);
    await verifyInstall(db, home, keep);

    await removeInstall(db, home, "demo");
    expect(await blobNames(home)).toEqual([]);
    expect(listInstalls(db)).toEqual([]);
  });

  test("gc keeps active digests even without metadata", async () => {
    const home = await makeHome();
    const db = open(home);
    const installed = await installArchive(
      db,
      home,
      makeVerified("demo", "1.0.0", { "decli.json": "{}", "handler.ts": "export {}" }),
    );
    const digests = listInstallFiles(db, installed).map((file) => file.digest);

    await removeInstall(db, home, "demo", digests);
    for (const digest of digests) {
      expect(await Bun.file(blobPath(home, digest)).exists()).toBe(true);
    }

    expect(await gcStore(db, home)).toBe(digests.length);
    expect(await blobNames(home)).toEqual([]);
  });

  test("upgrades a legacy archive store schema", async () => {
    const home = await makeHome();
    const legacy = new Database(join(home, "store.db"));
    legacy.exec(`
      CREATE TABLE installs (
        name text NOT NULL,
        version text NOT NULL,
        digest text NOT NULL,
        archive_digest text NOT NULL,
        revision text NOT NULL,
        entry text NOT NULL,
        path text NOT NULL,
        installed_at text NOT NULL,
        PRIMARY KEY (name, version)
      );
      CREATE TABLE blobs (digest text PRIMARY KEY, path text NOT NULL, size integer NOT NULL);
    `);
    legacy
      .query(
        "INSERT INTO installs (name, version, digest, archive_digest, revision, entry, path, installed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run("old", "0.1.0", "manifest", "archive", "rev", "decli.json", join(home, "apps", "old"), "now");
    legacy.close();

    const db = open(home);
    expect(listInstalls(db).map((record) => record.name)).toEqual(["old"]);
    await expect(verifyInstall(db, home, listInstalls(db)[0]!)).rejects.toThrow(/needs reinstall/);

    await installArchive(db, home, makeVerified("demo", "1.0.0", { "decli.json": "{}" }));
    expect(listInstalls(db).map((record) => record.name)).toEqual(["demo", "old"]);
  });

  test("integrity check rejects corrupted and missing content", async () => {
    const home = await makeHome();
    const db = open(home);
    const verified = makeVerified("demo", "1.0.0", {
      "decli.json": "{}",
      "handler.ts": "export {}",
    });
    await installArchive(db, home, verified);
    const record = listInstalls(db)[0]!;
    const first = listInstallFiles(db, record)[0]!;

    await Bun.write(blobPath(home, first.digest), "tampered");
    await expect(verifyInstall(db, home, record)).rejects.toThrow(/corrupted/);

    await installArchive(db, home, verified);
    await expect(verifyInstall(db, home, record)).resolves.toBeUndefined();

    await rm(blobPath(home, first.digest));
    await expect(verifyInstall(db, home, record)).rejects.toThrow(/needs reinstall/);

    await installArchive(db, home, verified);
    await Bun.write(join(record.path, first.relativePath), "tampered");
    await expect(verifyInstall(db, home, record)).rejects.toThrow(/corrupted/);
  });
});
