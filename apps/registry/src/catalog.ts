import type { Database } from "./db";

export interface PackageSummary {
  name: string;
  description: string;
  latestVersion: string | null;
}

export interface VersionSummary {
  version: string;
  digest: string;
  revision: string;
  publishedAt: string;
  signed: boolean;
}

export interface PackageDetails {
  name: string;
  description: string;
  versions: VersionSummary[];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

function asIso(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function signedOf(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return false;
    }
  }
  return false;
}

export async function listPackages(sql: Database, query: string): Promise<PackageSummary[]> {
  const rows = await sql`
    SELECT
      p.name,
      p.description,
      (
        SELECT v.version
        FROM versions v
        WHERE v.package_name = p.name
        ORDER BY v.published_at DESC
        LIMIT 1
      ) AS latest_version
    FROM packages p
    WHERE (${query} = '' OR p.name ILIKE '%' || ${query} || '%')
    ORDER BY p.name
  `;

  return rows.map((row: unknown) => {
    const record = row as Record<string, unknown>;
    return {
      name: asString(record.name),
      description: asString(record.description),
      latestVersion:
        record.latest_version === null || record.latest_version === undefined
          ? null
          : asString(record.latest_version),
    };
  });
}

export async function getPackage(sql: Database, name: string): Promise<PackageDetails | null> {
  const packageRows = await sql`
    SELECT name, description FROM packages WHERE name = ${name} LIMIT 1
  `;
  const packageRow = packageRows[0] as Record<string, unknown> | undefined;
  if (packageRow === undefined) {
    return null;
  }

  const versionRows = await sql`
    SELECT version, digest, revision, published_at, signatures
    FROM versions
    WHERE package_name = ${name}
    ORDER BY published_at DESC
  `;

  return {
    name: asString(packageRow.name),
    description: asString(packageRow.description),
    versions: versionRows.map((row: unknown) => {
      const record = row as Record<string, unknown>;
      return {
        version: asString(record.version),
        digest: asString(record.digest),
        revision: asString(record.revision),
        publishedAt: asIso(record.published_at),
        signed: signedOf(record.signatures),
      };
    }),
  };
}

export async function getVersion(
  sql: Database,
  name: string,
  version: string,
): Promise<VersionSummary | null> {
  const rows = await sql`
    SELECT version, digest, revision, published_at, signatures
    FROM versions
    WHERE package_name = ${name} AND version = ${version}
    LIMIT 1
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  if (row === undefined) {
    return null;
  }
  return {
    version: asString(row.version),
    digest: asString(row.digest),
    revision: asString(row.revision),
    publishedAt: asIso(row.published_at),
    signed: signedOf(row.signatures),
  };
}

export async function getArchivePath(
  sql: Database,
  name: string,
  version: string,
): Promise<{ path: string; digest: string } | null> {
  const rows = await sql`
    SELECT archive_path, digest
    FROM versions
    WHERE package_name = ${name} AND version = ${version}
    LIMIT 1
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  if (row === undefined) {
    return null;
  }
  return { path: asString(row.archive_path), digest: asString(row.digest) };
}
