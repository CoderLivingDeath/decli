import type { PackageManifest } from "./package";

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
  const keys = Object.keys(record).sort();
  return `{${keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

export function manifestDigest(manifest: PackageManifest): string {
  const { signatures: _signatures, revision: _revision, ...unsigned } = manifest;
  return sha256Hex(stableStringify(unsigned));
}

export async function importEd25519PublicKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    raw as never,
    { name: "Ed25519" } as never,
    false,
    ["verify"] as never,
  ) as Promise<CryptoKey>;
}

export async function verifyEd25519(
  publicKey: Uint8Array,
  signature: Uint8Array,
  data: Uint8Array,
): Promise<boolean> {
  const key = await importEd25519PublicKey(publicKey);
  return crypto.subtle.verify(
    "Ed25519" as never,
    key,
    signature as never,
    data as never,
  ) as Promise<boolean>;
}
