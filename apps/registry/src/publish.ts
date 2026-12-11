import { channelOf } from "./catalog";
import type { RegistryConfig } from "./config";
import type { Database } from "./db";
import { HttpError, isUniqueViolation } from "./errors";
import { verifyPackage } from "./package";
import { createArchiveStorage } from "./store";

export interface PublishedPackage {
  name: string;
  version: string;
  digest: string;
  revision: string;
}

export async function publishPackage(
  sql: Database,
  config: RegistryConfig,
  bytes: Uint8Array,
): Promise<PublishedPackage> {
  const verified = await verifyPackage(bytes, config.trustedKeys);
  const archivePath = await createArchiveStorage(config.dataDir, config.storage).save(
    verified.digest,
    bytes,
  );
  const description = verified.manifest.description ?? "";

  try {
    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO packages (name, description)
        VALUES (${verified.manifest.name}, ${description})
        ON CONFLICT (name) DO UPDATE
        SET description = EXCLUDED.description, updated_at = now()
      `;
      await tx`
        INSERT INTO versions (
          package_name, version, channel, digest, revision, manifest, archive_path, signatures
        )
        VALUES (
          ${verified.manifest.name},
          ${verified.manifest.version},
          ${channelOf(verified.manifest.version)},
          ${verified.digest},
          ${verified.revision},
          CAST(${JSON.stringify(verified.manifest)} AS jsonb),
          ${archivePath},
          CAST(${JSON.stringify(verified.manifest.signatures)} AS jsonb)
        )
      `;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(
        409,
        "version_exists",
        `${verified.manifest.name}@${verified.manifest.version} is already published`,
      );
    }
    throw error;
  }

  return {
    name: verified.manifest.name,
    version: verified.manifest.version,
    digest: verified.digest,
    revision: verified.revision,
  };
}
