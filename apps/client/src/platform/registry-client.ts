import { PlatformError } from "./errors";

export type ReleaseChannel = "stable" | "beta";

export interface RegistryPackageSummary {
  name: string;
  description: string;
  latestVersion: string | null;
  latestBeta?: string | null;
}

export interface RegistryVersionSummary {
  version: string;
  channel?: ReleaseChannel;
  digest: string;
  revision: string;
  publishedAt: string;
  signed: boolean;
}

export interface RegistryPackageDetails {
  name: string;
  description: string;
  versions: RegistryVersionSummary[];
}

export interface PublishedResult {
  name: string;
  version: string;
  digest: string;
  revision: string;
}

export function isPrerelease(version: string): boolean {
  // Build metadata после "+" не делает версию prerelease.
  return version.split("+")[0]!.includes("-");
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
  versions: readonly { version: string }[],
  includePrerelease = false,
): string | undefined {
  return versions
    .filter((entry) => includePrerelease || !isPrerelease(entry.version))
    .sort((left, right) => compareVersions(left.version, right.version))
    .at(-1)?.version;
}

async function requestJson<T>(
  registry: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${registry}${path}`, {
      ...init,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new PlatformError(
      `cannot reach registry ${registry}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!response.ok) {
    let message = `registry returned ${response.status}`;
    try {
      const body = (await response.json()) as { error?: { message?: unknown } };
      if (typeof body.error?.message === "string") {
        message = body.error.message;
      }
    } catch {
      // keep the status message
    }
    throw new PlatformError(message);
  }

  return (await response.json()) as T;
}

function authorization(token: string | undefined): Record<string, string> {
  return token === undefined ? {} : { authorization: `Bearer ${token}` };
}

export async function search(
  registry: string,
  query: string,
  token?: string,
): Promise<RegistryPackageSummary[]> {
  const body = await requestJson<{ packages?: RegistryPackageSummary[] }>(
    registry,
    `/v1/packages?q=${encodeURIComponent(query)}`,
    { headers: authorization(token) },
  );
  return body.packages ?? [];
}

export async function getPackage(
  registry: string,
  name: string,
  token?: string,
): Promise<RegistryPackageDetails> {
  return requestJson<RegistryPackageDetails>(
    registry,
    `/v1/packages/${encodeURIComponent(name)}`,
    { headers: authorization(token) },
  );
}

export async function getVersion(
  registry: string,
  name: string,
  version: string,
  token?: string,
): Promise<RegistryVersionSummary> {
  if (version === "latest" || version === "stable" || version === "beta") {
    const channel: ReleaseChannel = version === "beta" ? "beta" : "stable";
    const details = await getPackage(registry, name, token);
    // beta is cumulative: stable releases are also eligible on that channel.
    const candidates =
      channel === "beta"
        ? details.versions
        : details.versions.filter(
            (entry) => (entry.channel ?? (isPrerelease(entry.version) ? "beta" : "stable")) === "stable",
          );
    const latest = highestVersion(candidates, channel === "beta");
    if (latest === undefined) {
      throw new PlatformError(`package ${name} has no ${channel} versions`);
    }
    version = latest;
  }
  return requestJson<RegistryVersionSummary>(
    registry,
    `/v1/packages/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
    { headers: authorization(token) },
  );
}

export async function download(
  registry: string,
  name: string,
  version: string,
  token?: string,
): Promise<{ bytes: Uint8Array; digest: string }> {
  const url = `${registry}/v1/packages/${encodeURIComponent(name)}/${encodeURIComponent(version)}/download`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: authorization(token),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new PlatformError(
      `cannot download ${name}@${version}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) {
    throw new PlatformError(`cannot download ${name}@${version}: registry returned ${response.status}`);
  }
  const digest = response.headers.get("x-decli-digest");
  if (digest === null || digest.length === 0) {
    throw new PlatformError(`registry did not return a digest for ${name}@${version}`);
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), digest };
}

export async function publish(
  registry: string,
  token: string,
  bytes: Uint8Array,
): Promise<PublishedResult> {
  let response: Response;
  try {
    response = await fetch(`${registry}/v1/packages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/gzip",
      },
      body: bytes,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    throw new PlatformError(
      `cannot publish to ${registry}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!response.ok) {
    let message = `publish failed with status ${response.status}`;
    try {
      const body = (await response.json()) as { error?: { message?: unknown } };
      if (typeof body.error?.message === "string") {
        message = body.error.message;
      }
    } catch {
      // keep the status message
    }
    throw new PlatformError(message);
  }

  return (await response.json()) as PublishedResult;
}
