import type { Database } from "./db";

export type PackageVisibility = "public" | "internal";
export type ReleaseChannel = "stable" | "beta";

export interface PackageSummary {
  name: string;
  description: string;
  latestVersion: string | null;
  latestBeta: string | null;
  visibility: PackageVisibility;
}

export interface VersionSummary {
  version: string;
  channel: ReleaseChannel;
  digest: string;
  revision: string;
  publishedAt: string;
  signed: boolean;
  hidden: boolean;
  visibility: PackageVisibility;
}

export interface PackageDetails {
  name: string;
  description: string;
  visibility: PackageVisibility;
  versions: VersionSummary[];
}

export interface ListPackagesOptions {
  includeInternal?: boolean;
}

export interface GetPackageOptions {
  includeInternal?: boolean;
  includeHidden?: boolean;
}

export interface GetVersionOptions {
  includeInternal?: boolean;
}

export interface GetArchiveOptions {
  includeInternal?: boolean;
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

function asBoolean(value: unknown): boolean {
  return value === true || value === "true" || value === "t";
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

function visibilityOf(value: unknown): PackageVisibility {
  return value === "internal" ? "internal" : "public";
}

export function isPrerelease(version: string): boolean {
  // Build metadata после "+" не делает версию prerelease.
  return version.split("+")[0]!.includes("-");
}

export function channelOf(version: string): ReleaseChannel {
  return isPrerelease(version) ? "beta" : "stable";
}

function asChannel(value: unknown, version: string): ReleaseChannel {
  if (value === "beta" || value === "stable") {
    return value;
  }
  return channelOf(version);
}

function coreParts(version: string): string[] {
  const withoutBuild = version.split("+")[0]!;
  const dash = withoutBuild.indexOf("-");
  return (dash === -1 ? withoutBuild : withoutBuild.slice(0, dash)).split(".");
}

function prereleaseParts(version: string): string[] {
  const withoutBuild = version.split("+")[0]!;
  const dash = withoutBuild.indexOf("-");
  return dash === -1 ? [] : withoutBuild.slice(dash + 1).split(".");
}

export function compareVersions(left: string, right: string): number {
  const leftParts = coreParts(left);
  const rightParts = coreParts(right);
  for (let index = 0; index < 3; index += 1) {
    const leftValue = Number(leftParts[index] ?? "0");
    const rightValue = Number(rightParts[index] ?? "0");
    if (leftValue !== rightValue) {
      return leftValue - rightValue;
    }
  }

  const leftPre = prereleaseParts(left);
  const rightPre = prereleaseParts(right);
  // Версия без prerelease старше той же версии с prerelease.
  if (leftPre.length === 0 || rightPre.length === 0) {
    return rightPre.length - leftPre.length;
  }

  for (let index = 0; index < Math.max(leftPre.length, rightPre.length); index += 1) {
    const leftPart = leftPre[index];
    const rightPart = rightPre[index];
    if (leftPart === undefined) {
      return -1;
    }
    if (rightPart === undefined) {
      return 1;
    }
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) {
      const difference = Number(leftPart) - Number(rightPart);
      if (difference !== 0) {
        return difference;
      }
    } else if (leftNumeric) {
      return -1;
    } else if (rightNumeric) {
      return 1;
    } else {
      const difference = leftPart.localeCompare(rightPart);
      if (difference !== 0) {
        return difference;
      }
    }
  }

  return 0;
}

export function highestVersion(
  versions: readonly { version: string; channel?: ReleaseChannel }[],
  channel: ReleaseChannel = "stable",
): string | undefined {
  return versions
    .filter((entry) => channel === "beta" || (entry.channel ?? channelOf(entry.version)) === "stable")
    .sort((left, right) => compareVersions(left.version, right.version))
    .at(-1)?.version;
}

export async function listPackages(
  sql: Database,
  query: string,
  options: ListPackagesOptions = {},
): Promise<PackageSummary[]> {
  const includeInternal = options.includeInternal ?? false;
  const rows = await sql`
    SELECT p.name, p.description, p.visibility, v.version
    FROM packages p
    LEFT JOIN versions v
      ON v.package_name = p.name AND v.hidden = false
    WHERE (${query} = '' OR p.name ILIKE '%' || ${query} || '%')
      AND (${includeInternal} OR p.visibility = 'public')
    ORDER BY p.name, v.published_at DESC
  `;

  const packages = new Map<
    string,
    {
      description: string;
      visibility: PackageVisibility;
      versions: { version: string; channel: ReleaseChannel }[];
    }
  >();

  for (const row of rows as unknown[]) {
    const record = row as Record<string, unknown>;
    const name = asString(record.name);
    const entry = packages.get(name) ?? {
      description: asString(record.description),
      visibility: visibilityOf(record.visibility),
      versions: [],
    };
    if (record.version !== null && record.version !== undefined) {
      const version = asString(record.version);
      entry.versions.push({ version, channel: asChannel(record.channel, version) });
    }
    packages.set(name, entry);
  }

  return [...packages.entries()]
    .map(([name, entry]) => ({
      name,
      description: entry.description,
      latestVersion: highestVersion(entry.versions, "stable") ?? null,
      latestBeta: highestVersion(entry.versions, "beta") ?? null,
      visibility: entry.visibility,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function getPackage(
  sql: Database,
  name: string,
  options: GetPackageOptions = {},
): Promise<PackageDetails | null> {
  const includeInternal = options.includeInternal ?? false;
  const includeHidden = options.includeHidden ?? false;

  const packageRows = await sql`
    SELECT name, description, visibility
    FROM packages
    WHERE name = ${name} AND (${includeInternal} OR visibility = 'public')
    LIMIT 1
  `;
  const packageRow = packageRows[0] as Record<string, unknown> | undefined;
  if (packageRow === undefined) {
    return null;
  }

  const versionRows = await sql`
    SELECT version, channel, digest, revision, published_at, signatures, hidden
    FROM versions
    WHERE package_name = ${name} AND (${includeHidden} OR hidden = false)
    ORDER BY published_at DESC
  `;

  return {
    name: asString(packageRow.name),
    description: asString(packageRow.description),
    visibility: visibilityOf(packageRow.visibility),
    versions: versionRows.map((row: unknown) => {
      const record = row as Record<string, unknown>;
      const version = asString(record.version);
      return {
        version,
        channel: asChannel(record.channel, version),
        digest: asString(record.digest),
        revision: asString(record.revision),
        publishedAt: asIso(record.published_at),
        signed: signedOf(record.signatures),
        hidden: asBoolean(record.hidden),
        visibility: visibilityOf(packageRow.visibility),
      };
    }),
  };
}

export async function getVersion(
  sql: Database,
  name: string,
  version: string,
  options: GetVersionOptions = {},
): Promise<VersionSummary | null> {
  const includeInternal = options.includeInternal ?? false;
  const rows = await sql`
    SELECT v.version, v.channel, v.digest, v.revision, v.published_at, v.signatures, v.hidden, p.visibility
    FROM versions v
    JOIN packages p ON p.name = v.package_name
    WHERE v.package_name = ${name}
      AND v.version = ${version}
      AND (${includeInternal} OR p.visibility = 'public')
    LIMIT 1
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  if (row === undefined) {
    return null;
  }
  return {
    version: asString(row.version),
    channel: asChannel(row.channel, asString(row.version)),
    digest: asString(row.digest),
    revision: asString(row.revision),
    publishedAt: asIso(row.published_at),
    signed: signedOf(row.signatures),
    hidden: asBoolean(row.hidden),
    visibility: visibilityOf(row.visibility),
  };
}

export async function getArchivePath(
  sql: Database,
  name: string,
  version: string,
  options: GetArchiveOptions = {},
): Promise<{ path: string; digest: string } | null> {
  const includeInternal = options.includeInternal ?? false;
  const rows = await sql`
    SELECT v.archive_path, v.digest
    FROM versions v
    JOIN packages p ON p.name = v.package_name
    WHERE v.package_name = ${name}
      AND v.version = ${version}
      AND (${includeInternal} OR p.visibility = 'public')
    LIMIT 1
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  if (row === undefined) {
    return null;
  }
  return { path: asString(row.archive_path), digest: asString(row.digest) };
}

export async function setPackageVisibility(
  sql: Database,
  name: string,
  visibility: PackageVisibility,
  actorTokenId: string,
): Promise<boolean> {
  return await sql.begin(async (tx) => {
    const rows = await tx`
      UPDATE packages
      SET visibility = ${visibility}, updated_at = now()
      WHERE name = ${name}
      RETURNING name
    `;
    if (rows.length === 0) {
      return false;
    }
    await tx`
      INSERT INTO audit_log (actor_token_id, action, package_name, version)
      VALUES (${actorTokenId}, ${`visibility:${visibility}`}, ${name}, NULL)
    `;
    return true;
  });
}

export async function setVersionHidden(
  sql: Database,
  name: string,
  version: string,
  hidden: boolean,
  actorTokenId: string,
): Promise<boolean> {
  return await sql.begin(async (tx) => {
    const rows = await tx`
      UPDATE versions
      SET hidden = ${hidden}
      WHERE package_name = ${name} AND version = ${version}
      RETURNING version
    `;
    if (rows.length === 0) {
      return false;
    }
    await tx`
      INSERT INTO audit_log (actor_token_id, action, package_name, version)
      VALUES (${actorTokenId}, ${hidden ? "hide" : "unhide"}, ${name}, ${version})
    `;
    return true;
  });
}

export interface AuditEntry {
  id: string;
  actor: string | null;
  action: string;
  packageName: string;
  version: string | null;
  createdAt: string;
}

export interface ListAuditOptions {
  packageName?: string;
  limit?: number;
}

export async function listAudit(
  sql: Database,
  options: ListAuditOptions = {},
): Promise<AuditEntry[]> {
  const packageName = options.packageName ?? null;
  const limit = options.limit ?? 200;
  const rows = await sql`
    SELECT a.id, a.action, a.package_name, a.version, a.created_at, t.name AS actor
    FROM audit_log a
    LEFT JOIN tokens t ON t.id = a.actor_token_id
    WHERE (${packageName}::text IS NULL OR a.package_name = ${packageName})
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${limit}
  `;

  return rows.map((row: unknown) => {
    const record = row as Record<string, unknown>;
    return {
      id: String(record.id),
      actor: record.actor === null || record.actor === undefined ? null : asString(record.actor),
      action: asString(record.action),
      packageName: asString(record.package_name),
      version:
        record.version === null || record.version === undefined
          ? null
          : asString(record.version),
      createdAt: asIso(record.created_at),
    };
  });
}

export async function recordDeletionAttempt(
  sql: Database,
  name: string,
  version: string,
  actorTokenId: string,
): Promise<void> {
  await sql`
    INSERT INTO audit_log (actor_token_id, action, package_name, version)
    VALUES (${actorTokenId}, 'delete', ${name}, ${version})
  `;
}
