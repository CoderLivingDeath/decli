import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PlatformError } from "./errors";
import { compareVersions } from "./registry-client";
import { sha256Hex, type VerifiedArchive } from "./package-format";

export interface InstallRecord {
  name: string;
  version: string;
  digest: string;
  revision: string;
  entry: string;
  path: string;
  installedAt: string;
}

export interface InstallFile {
  relativePath: string;
  digest: string;
}

interface InstallRow {
  name: string;
  version: string;
  digest: string;
  revision: string;
  entry: string;
  path: string;
  installed_at: string;
}

interface DigestRow {
  digest: string;
}

interface InstallFileRow {
  relative_path: string;
  digest: string;
}

function installKey(name: string, version: string): string {
  return `${name}@${version}`;
}

export function openStore(home: string): Database {
  mkdirSync(home, { recursive: true });
  const db = new Database(join(home, "store.db"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS installs (
      name text NOT NULL,
      version text NOT NULL,
      digest text NOT NULL,
      revision text NOT NULL,
      entry text NOT NULL,
      path text NOT NULL,
      installed_at text NOT NULL,
      PRIMARY KEY (name, version)
    );
    CREATE TABLE IF NOT EXISTS files (
      digest text PRIMARY KEY,
      path text NOT NULL,
      size integer NOT NULL
    );
    CREATE TABLE IF NOT EXISTS install_files (
      install text NOT NULL,
      relative_path text NOT NULL,
      digest text NOT NULL,
      PRIMARY KEY (install, relative_path)
    );
    DROP TABLE IF EXISTS blobs;
  `);
  migrateLegacyInstalls(db);
  return db;
}

/** Старая схема держала один архивный blob; колонку archive_digest убираем. */
function migrateLegacyInstalls(db: Database): void {
  const columns = db.query("PRAGMA table_info(installs)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "archive_digest")) {
    return;
  }
  db.transaction(() => {
    db.exec(`
      DROP TABLE IF EXISTS installs_legacy;
      ALTER TABLE installs RENAME TO installs_legacy;
      CREATE TABLE installs (
        name text NOT NULL,
        version text NOT NULL,
        digest text NOT NULL,
        revision text NOT NULL,
        entry text NOT NULL,
        path text NOT NULL,
        installed_at text NOT NULL,
        PRIMARY KEY (name, version)
      );
      INSERT INTO installs (name, version, digest, revision, entry, path, installed_at)
        SELECT name, version, digest, revision, entry, path, installed_at FROM installs_legacy;
      DROP TABLE installs_legacy;
    `);
  })();
}

export function blobPath(home: string, digest: string): string {
  return join(home, "blobs", digest);
}

function toRecord(row: InstallRow): InstallRecord {
  return {
    name: row.name,
    version: row.version,
    digest: row.digest,
    revision: row.revision,
    entry: row.entry,
    path: row.path,
    installedAt: row.installed_at,
  };
}

/**
 * Пишет контент в per-file CAS, затем материализует каталог установки из blobs
 * и только после этого коммитит метаданные. Падение до коммита оставляет
 * install невидимым, а blobs — кандидатами на GC.
 */
export async function installArchive(
  db: Database,
  home: string,
  verified: VerifiedArchive,
): Promise<InstallRecord> {
  const { manifest, digest } = verified;
  const installDir = join(home, "apps", manifest.name, manifest.version);
  const key = installKey(manifest.name, manifest.version);

  await mkdir(join(home, "blobs"), { recursive: true });
  for (const entry of manifest.files) {
    const file = verified.files.get(entry.path);
    if (file === undefined) {
      throw new PlatformError(`package is missing ${entry.path}`);
    }
    // Одинаковый файл в разных ревизиях даёт один и тот же blob.
    await Bun.write(blobPath(home, entry.sha256), file);
  }

  await rm(installDir, { recursive: true, force: true });
  for (const entry of manifest.files) {
    const target = join(installDir, entry.path);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, Bun.file(blobPath(home, entry.sha256)));
  }

  const entryPath = join(installDir, manifest.entry);
  if (!(await Bun.file(entryPath).exists())) {
    throw new PlatformError(`package entry ${manifest.entry} is missing after extraction`);
  }

  const installedAt = new Date().toISOString();
  db.transaction(() => {
    for (const entry of manifest.files) {
      db.query(
        `INSERT INTO files (digest, path, size) VALUES (?, ?, ?)
         ON CONFLICT (digest) DO UPDATE SET path = excluded.path, size = excluded.size`,
      ).run(entry.sha256, blobPath(home, entry.sha256), entry.size);
    }
    db.query("DELETE FROM install_files WHERE install = ?").run(key);
    const insertFile = db.query(
      "INSERT INTO install_files (install, relative_path, digest) VALUES (?, ?, ?)",
    );
    for (const entry of manifest.files) {
      insertFile.run(key, entry.path, entry.sha256);
    }
    db.query(
      `INSERT INTO installs (name, version, digest, revision, entry, path, installed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (name, version) DO UPDATE SET
         digest = excluded.digest,
         revision = excluded.revision,
         entry = excluded.entry,
         path = excluded.path,
         installed_at = excluded.installed_at`,
    ).run(
      manifest.name,
      manifest.version,
      digest,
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

export function listInstallFiles(db: Database, record: InstallRecord): InstallFile[] {
  const rows = db
    .query("SELECT relative_path, digest FROM install_files WHERE install = ? ORDER BY relative_path")
    .all(installKey(record.name, record.version)) as InstallFileRow[];
  return rows.map((row) => ({ relativePath: row.relative_path, digest: row.digest }));
}

/**
 * Удаляет инсталляцию и запускает GC. `activeDigests` — digest'ы файлов
 * исполняющейся ревизии, которые нельзя удалять даже без метаданных.
 */
export async function removeInstall(
  db: Database,
  home: string,
  reference: string,
  activeDigests: Iterable<string> = [],
): Promise<InstallRecord | undefined> {
  const record = resolveInstall(db, reference);
  if (record === undefined) {
    return undefined;
  }
  const key = installKey(record.name, record.version);
  db.transaction(() => {
    db.query("DELETE FROM install_files WHERE install = ?").run(key);
    db.query("DELETE FROM installs WHERE name = ? AND version = ?").run(record.name, record.version);
  })();
  await rm(record.path, { recursive: true, force: true });
  await gcStore(db, home, activeDigests);
  return record;
}

/**
 * Удаляет blobs без ссылок в `install_files`. Установленные ревизии защищены
 * метаданными, исполняемые — `activeDigests`.
 *
 * shortcut: GC может пересечься с параллельной установкой до её коммита;
 * нужен mtime-грейс, когда появятся конкурентные установки.
 */
export async function gcStore(
  db: Database,
  home: string,
  activeDigests: Iterable<string> = [],
): Promise<number> {
  const keep = new Set(activeDigests);
  for (const row of db.query("SELECT DISTINCT digest FROM install_files").all() as DigestRow[]) {
    keep.add(row.digest);
  }
  db.transaction(() => {
    for (const row of db.query("SELECT digest FROM files").all() as DigestRow[]) {
      if (!keep.has(row.digest)) {
        db.query("DELETE FROM files WHERE digest = ?").run(row.digest);
      }
    }
  })();

  const directory = join(home, "blobs");
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const name of names) {
    if (keep.has(name)) {
      continue;
    }
    await rm(join(directory, name), { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

/**
 * Проверяет перед запуском, что blobs и материализованные файлы ещё совпадают
 * с digest'ами из метаданных.
 */
export async function verifyInstall(
  db: Database,
  home: string,
  record: InstallRecord,
): Promise<void> {
  const files = listInstallFiles(db, record);
  if (files.length === 0) {
    throw new PlatformError(
      `package ${record.name}@${record.version} needs reinstall: stored file metadata is missing`,
    );
  }

  for (const entry of files) {
    const blob = Bun.file(blobPath(home, entry.digest));
    if (!(await blob.exists())) {
      throw new PlatformError(
        `package ${record.name}@${record.version} needs reinstall: blob for ${entry.relativePath} is missing`,
      );
    }
    if (sha256Hex(new Uint8Array(await blob.arrayBuffer())) !== entry.digest) {
      throw new PlatformError(
        `package ${record.name}@${record.version} is corrupted: ${entry.relativePath} digest mismatch`,
      );
    }

    const extracted = Bun.file(join(record.path, entry.relativePath));
    if (!(await extracted.exists())) {
      throw new PlatformError(
        `package ${record.name}@${record.version} needs reinstall: ${entry.relativePath} is missing`,
      );
    }
    if (sha256Hex(new Uint8Array(await extracted.arrayBuffer())) !== entry.digest) {
      throw new PlatformError(
        `package ${record.name}@${record.version} is corrupted: ${entry.relativePath} digest mismatch`,
      );
    }
  }
}

export function closeStore(db: Database): void {
  db.close();
}
