import { PlatformError } from "./errors";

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

export interface VerifiedArchive {
  manifest: PackageManifest;
  digest: string;
  files: Map<string, File>;
}

export function sha256Hex(data: string | Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(data).digest("hex");
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

export function manifestDigest(manifest: PackageManifest): string {
  const { signatures: _signatures, revision: _revision, ...unsigned } = manifest;
  return sha256Hex(stableStringify(unsigned));
}

export function assertSafePath(path: string): void {
  if (
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    /^[A-Za-z]:/.test(path)
  ) {
    throw new PlatformError(`unsafe package path: ${path}`);
  }
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new PlatformError(`unsafe package path: ${path}`);
  }
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new PlatformError(`manifest field ${key} must be a non-empty string`);
  }
  return value;
}

function requireNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new PlatformError(`manifest field ${key} must be a number`);
  }
  return value;
}

export function parseManifest(input: unknown): PackageManifest {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new PlatformError("manifest must be an object");
  }
  const record = input as Record<string, unknown>;
  const files = record.files;
  if (!Array.isArray(files) || files.length === 0) {
    throw new PlatformError("manifest field files must be a non-empty array");
  }
  const signatures = record.signatures;
  if (!Array.isArray(signatures) || signatures.length === 0) {
    throw new PlatformError("manifest field signatures must be a non-empty array");
  }

  return {
    manifestVersion: requireNumber(record, "manifestVersion"),
    name: requireString(record, "name"),
    version: requireString(record, "version"),
    revision: requireString(record, "revision"),
    specVersion: requireNumber(record, "specVersion"),
    decliEngine: requireString(record, "decliEngine"),
    entry: requireString(record, "entry"),
    files: files.map((entry, index) => {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        throw new PlatformError(`files[${index}] must be an object`);
      }
      const file = entry as Record<string, unknown>;
      const path = requireString(file, "path");
      assertSafePath(path);
      const size = requireNumber(file, "size");
      if (!Number.isInteger(size) || size < 0) {
        throw new PlatformError(`files[${index}].size must be a non-negative integer`);
      }
      const sha256 = requireString(file, "sha256");
      if (!/^[0-9a-f]{64}$/i.test(sha256)) {
        throw new PlatformError(`files[${index}].sha256 must be a hex SHA-256 digest`);
      }
      return { path, size, sha256: sha256.toLowerCase() };
    }),
    signatures: signatures.map((entry, index) => {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        throw new PlatformError(`signatures[${index}] must be an object`);
      }
      const signature = entry as Record<string, unknown>;
      return {
        keyId: requireString(signature, "keyId"),
        algorithm: requireString(signature, "algorithm"),
        value: requireString(signature, "value"),
      };
    }),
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
    const key = (await crypto.subtle.importKey(
      "raw",
      publicKey as never,
      { name: "Ed25519" } as never,
      false,
      ["verify"] as never,
    )) as CryptoKey;
    const bytes = Buffer.from(signature.value, "base64");
    const valid = (await crypto.subtle.verify(
      "Ed25519" as never,
      key,
      new Uint8Array(bytes) as never,
      payload as never,
    )) as boolean;
    if (valid) {
      return;
    }
  }
  throw new PlatformError("package signature does not verify against a trusted key");
}

export async function readArchive(bytes: Uint8Array): Promise<Map<string, File>> {
  try {
    const archive = new Bun.Archive(bytes);
    return await archive.files();
  } catch {
    throw new PlatformError("package is not a readable tar or tar.gz archive");
  }
}

export async function verifyArchive(
  bytes: Uint8Array,
  trustedKeys: Record<string, Uint8Array> = {},
): Promise<VerifiedArchive> {
  const files = await readArchive(bytes);
  const manifestFile = files.get("manifest.json");
  if (manifestFile === undefined) {
    throw new PlatformError("package has no root manifest.json");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(await manifestFile.text());
  } catch {
    throw new PlatformError("manifest.json is not valid JSON");
  }

  const manifest = parseManifest(raw);
  for (const entry of manifest.files) {
    const file = files.get(entry.path);
    if (file === undefined) {
      throw new PlatformError(`package is missing ${entry.path}`);
    }
    if (file.size !== entry.size) {
      throw new PlatformError(`${entry.path} size does not match the manifest`);
    }
    const digest = sha256Hex(new Uint8Array(await file.arrayBuffer()));
    if (digest !== entry.sha256) {
      throw new PlatformError(`${entry.path} digest does not match the manifest`);
    }
  }

  const digest = manifestDigest(manifest);
  if (Object.keys(trustedKeys).length > 0) {
    await verifySignature(manifest, digest, trustedKeys);
  }

  return { manifest, digest, files };
}

export function importTrustedKeys(raw: string | undefined): Record<string, Uint8Array> {
  if (raw === undefined || raw.trim() === "") {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PlatformError("DECLI_TRUSTED_KEYS must be a JSON object of keyId to base64 public key");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PlatformError("DECLI_TRUSTED_KEYS must be a JSON object of keyId to base64 public key");
  }
  const keys: Record<string, Uint8Array> = {};
  for (const [keyId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== "string") {
      throw new PlatformError(`trusted key ${keyId} must be a base64 string`);
    }
    const bytes = Buffer.from(value, "base64");
    if (bytes.byteLength !== 32) {
      throw new PlatformError(`trusted key ${keyId} must decode to 32 bytes`);
    }
    keys[keyId] = new Uint8Array(bytes);
  }
  return keys;
}

export async function signManifest(
  manifest: PackageManifest,
  keyId: string,
  privateKeyPkcs8Base64: string,
): Promise<PackageManifest> {
  const digest = manifestDigest(manifest);
  const key = (await crypto.subtle.importKey(
    "pkcs8",
    Buffer.from(privateKeyPkcs8Base64, "base64") as never,
    { name: "Ed25519" } as never,
    false,
    ["sign"] as never,
  )) as CryptoKey;
  const signature = (await crypto.subtle.sign(
    "Ed25519" as never,
    key,
    new TextEncoder().encode(digest) as never,
  )) as ArrayBuffer;

  return {
    ...manifest,
    revision: digest,
    signatures: [
      {
        keyId,
        algorithm: "ed25519",
        value: Buffer.from(signature).toString("base64"),
      },
    ],
  };
}
