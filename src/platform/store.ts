import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PlatformError } from "./errors";
import { compareVersions } from "./registry-client";
import { sha256Hex, type VerifiedArchive } from "./package-format";

export interface InstallRecord {
  name: string;
  version: string;
  digest: string;
  archiveDigest: string;
  revision: string;
  entry: string;
  path: string;
  installedAt: string;
}

interface InstallRow {
  name: string;
  version: string;
  digest: string;
  archive_digest: string;
  revision: string;
  entry: string;
  path: string;
  installed_at: string;
}

export function openStore(home: string): Database {
  mkdirSync(home, { recursive: true });
  const db = new Database(join(home, "store.db"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS installs (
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
    CREATE TABLE IF NOT EXISTS blobs (
      digest text PRIMARY KEY,
      path text NOT NULL,
      size integer NOT NULL
    );
  `);
  try {
    db.exec("ALTER TABLE installs ADD COLUMN archive_digest text NOT NULL DEFAULT ''");
  } catch {
    // column already exists
  }
  return db;
}

export function blobPath(home: string, digest: string): string {
  return join(home, "blobs", `${digest}.tar.gz`);
}

function toRecord(row: InstallRow): InstallRecord {
  return {
    name: row.name,
    version: row.version,
    digest: row.digest,
    archiveDigest: row.archive_digest,
    revision: row.revision,
    entry: row.entry,
    path: row.path,
    installedAt: row.installed_at,
  };
}

export async function installArchive(
  db: Database,
  home: string,
  bytes: Uint8Array,
  verified: VerifiedArchive,
): Promise<InstallRecord> {
  const { manifest, digest, files } = verified;
  const archiveDigest = sha256Hex(bytes);
  const installDir = join(home, "apps", manifest.name, manifest.version);
  const blob = blobPath(home, archiveDigest);

  await mkdir(dirname(blob), { recursive: true });
  if (!(await Bun.file(blob).exists())) {
    await Bun.write(blob, bytes);
  }

  await rm(installDir, { recursive: true, force: true });
  for (const entry of manifest.files) {
    const file = files.get(entry.path);
    if (file === undefined) {
      throw new PlatformError(`package is missing ${entry.path}`);
    }
    const target = join(installDir, entry.path);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, await file.arrayBuffer());
  }

  const entryPath = join(installDir, manifest.entry);
  if (!(await Bun.file(entryPath).exists())) {
    throw new PlatformError(`package entry ${manifest.entry} is missing after extraction`);
  }

  const installedAt = new Date().toISOString();
  db.transaction(() => {
    db.query(
      `INSERT INTO blobs (digest, path, size) VALUES (?, ?, ?)
       ON CONFLICT (digest) DO UPDATE SET path = excluded.path, size = excluded.size`,
    ).run(archiveDigest, blob, bytes.byteLength);
    db.query(
      `INSERT INTO installs (name, version, digest, archive_digest, revision, entry, path, installed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (name, version) DO UPDATE SET
         digest = excluded.digest,
         archive_digest = excluded.archive_digest,
         revision = excluded.revision,
         entry = excluded.entry,
         path = excluded.path,
         installed_at = excluded.installed_at`,
    ).run(
      manifest.name,
      manifest.version,
      digest,
      archiveDigest,
      manifest.revision,
      manifest.entry,
      installDir,
      installedAt,
    );
  })();

  return {
    name: manifest.name,
    version: manifest.version,
    digest,
    archiveDigest,
    revision: manifest.revision,
    entry: manifest.entry,
    path: installDir,
    installedAt,
  };
}

export function listInstalls(db: Database): InstallRecord[] {
  const rows = db.query("SELECT * FROM installs ORDER BY name, version").all() as InstallRow[];
  return rows.map(toRecord);
}

export function resolveInstall(db: Database, reference: string): InstallRecord | undefined {
  const at = reference.lastIndexOf("@");
  const name = at > 0 ? reference.slice(0, at) : reference;
  const version = at > 0 ? reference.slice(at + 1) : undefined;

  const rows = (db.query("SELECT * FROM installs WHERE name = ?").all(name) as InstallRow[]).map(
    toRecord,
  );

  if (version !== undefined && version !== "latest") {
    return rows.find((row) => row.version === version);
  }

  return rows
    .filter((row) => !row.version.includes("-"))
    .sort((left, right) => compareVersions(left.version, right.version))
    .at(-1);
}

export async function removeInstall(db: Database, reference: string): Promise<InstallRecord | undefined> {
  const record = resolveInstall(db, reference);
  if (record === undefined) {
    return undefined;
  }
  db.query("DELETE FROM installs WHERE name = ? AND version = ?").run(record.name, record.version);
  await rm(record.path, { recursive: true, force: true });
  return record;
}

export async function verifyInstalledBlob(home: string, record: InstallRecord): Promise<void> {
  const digest = record.archiveDigest || record.digest;
  const blob = blobPath(home, digest);
  const file = Bun.file(blob);
  if (!(await file.exists())) {
    throw new PlatformError(`package ${record.name}@${record.version} needs reinstall: blob is missing`);
  }
  const actual = sha256Hex(new Uint8Array(await file.arrayBuffer()));
  if (actual !== digest) {
    throw new PlatformError(`package ${record.name}@${record.version} is corrupted: digest mismatch`);
  }
}

export function closeStore(db: Database): void {
  db.close();
}
