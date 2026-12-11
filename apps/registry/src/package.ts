import { HttpError } from "./errors";
import { manifestDigest, sha256Hex, verifyEd25519 } from "./crypto";

export interface PackageFileEntry {
  path: string;
  size: number;
  sha256: string;
}

export interface PackageSignature {
  keyId: string;
  algorithm: string;
  value: string;
}

export interface PackageManifest {
  manifestVersion: number;
  name: string;
  version: string;
  revision: string;
  specVersion: number;
  decliEngine: string;
  entry: string;
  files: PackageFileEntry[];
  signatures: PackageSignature[];
  createdAt: string;
  description?: string;
}

export interface VerifiedPackage {
  manifest: PackageManifest;
  digest: string;
  revision: string;
}

function invalid(message: string): never {
  throw new HttpError(400, "invalid_package", message);
}

function assertSafePath(path: string): void {
  if (
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    /^[A-Za-z]:/.test(path)
  ) {
    invalid(`unsafe archive path: ${path}`);
  }
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    invalid(`unsafe archive path: ${path}`);
  }
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) {
    invalid(`manifest field ${key} must be a non-empty string`);
  }
  return value;
}

function requireNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    invalid(`manifest field ${key} must be a number`);
  }
  return value;
}

export function parseManifest(input: unknown): PackageManifest {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    invalid("manifest must be an object");
  }
  const record = input as Record<string, unknown>;

  const files = record.files;
  if (!Array.isArray(files) || files.length === 0) {
    invalid("manifest field files must be a non-empty array");
  }
  const parsedFiles: PackageFileEntry[] = files.map((entry, index) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      invalid(`files[${index}] must be an object`);
    }
    const file = entry as Record<string, unknown>;
    const path = requireString(file, "path");
    assertSafePath(path);
    const size = requireNumber(file, "size");
    if (!Number.isInteger(size) || size < 0) {
      invalid(`files[${index}].size must be a non-negative integer`);
    }
    const sha256 = requireString(file, "sha256");
    if (!/^[0-9a-f]{64}$/i.test(sha256)) {
      invalid(`files[${index}].sha256 must be a hex SHA-256 digest`);
    }
    return { path, size, sha256: sha256.toLowerCase() };
  });

  const signatures = record.signatures;
  if (!Array.isArray(signatures) || signatures.length === 0) {
    invalid("manifest field signatures must be a non-empty array");
  }
  const parsedSignatures: PackageSignature[] = signatures.map((entry, index) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      invalid(`signatures[${index}] must be an object`);
    }
    const signature = entry as Record<string, unknown>;
    return {
      keyId: requireString(signature, "keyId"),
      algorithm: requireString(signature, "algorithm"),
      value: requireString(signature, "value"),
    };
  });

  return {
    manifestVersion: requireNumber(record, "manifestVersion"),
    name: requireString(record, "name"),
    version: requireString(record, "version"),
    revision: requireString(record, "revision"),
    specVersion: requireNumber(record, "specVersion"),
    decliEngine: requireString(record, "decliEngine"),
    entry: requireString(record, "entry"),
    files: parsedFiles,
    signatures: parsedSignatures,
    createdAt: requireString(record, "createdAt"),
    description: typeof record.description === "string" ? record.description : undefined,
  };
}

async function verifySignature(
  manifest: PackageManifest,
  digest: string,
  trustedKeys: Record<string, Uint8Array>,
): Promise<void> {
  const payload = new TextEncoder().encode(digest);

  for (const signature of manifest.signatures) {
    if (signature.algorithm !== "ed25519") {
      continue;
    }
    const publicKey = trustedKeys[signature.keyId];
    if (publicKey === undefined) {
      continue;
    }
    const bytes = Buffer.from(signature.value, "base64");
    if (bytes.byteLength !== 64) {
      continue;
    }
    if (await verifyEd25519(publicKey, new Uint8Array(bytes), payload)) {
      return;
    }
  }

  throw new HttpError(422, "invalid_signature", "no trusted signature verifies the manifest digest");
}

async function readManifest(files: Map<string, File>): Promise<PackageManifest> {
  const manifestFile = files.get("manifest.json");
  if (manifestFile === undefined) {
    throw new HttpError(400, "invalid_archive", "archive has no root manifest.json");
  }

  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(await manifestFile.text());
  } catch {
    throw new HttpError(400, "invalid_manifest", "manifest.json is not valid JSON");
  }

  return parseManifest(rawManifest);
}

export async function archiveManifestDigest(bytes: Uint8Array): Promise<string> {
  let archive: Bun.Archive;
  try {
    archive = new Bun.Archive(bytes);
  } catch {
    throw new HttpError(400, "invalid_archive", "body is not a readable tar or tar.gz archive");
  }
  return manifestDigest(await readManifest(await archive.files()));
}

export async function verifyPackage(
  bytes: Uint8Array,
  trustedKeys: Record<string, Uint8Array>,
): Promise<VerifiedPackage> {
  let archive: Bun.Archive;
  try {
    archive = new Bun.Archive(bytes);
  } catch {
    throw new HttpError(400, "invalid_archive", "body is not a readable tar or tar.gz archive");
  }

  const files = await archive.files();
  const manifest = await readManifest(files);

  for (const entry of manifest.files) {
    const file = files.get(entry.path);
    if (file === undefined) {
      throw new HttpError(422, "missing_file", `archive is missing ${entry.path}`);
    }
    if (file.size !== entry.size) {
      throw new HttpError(422, "file_size_mismatch", `${entry.path} size does not match the manifest`);
    }
    const digest = sha256Hex(new Uint8Array(await file.arrayBuffer()));
    if (digest !== entry.sha256) {
      throw new HttpError(422, "file_digest_mismatch", `${entry.path} digest does not match the manifest`);
    }
  }

  const digest = manifestDigest(manifest);
  await verifySignature(manifest, digest, trustedKeys);

  return { manifest, digest, revision: digest };
}
