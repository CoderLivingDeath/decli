import { manifestDigest, sha256Hex } from "../src/crypto";
import type { PackageManifest } from "../src/package";

export interface SignedFixture {
  bytes: Uint8Array;
  manifest: PackageManifest;
  digest: string;
  keyId: string;
  publicKey: Uint8Array;
}

export async function createSignedPackage(options: {
  keyId?: string;
  name?: string;
  version?: string;
  content?: string;
} = {}): Promise<SignedFixture> {
  const keyId = options.keyId ?? "test-key";
  const keyPair = await crypto.subtle.generateKey(
    { name: "Ed25519" } as never,
    true,
    ["sign", "verify"] as never,
  );
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const content = options.content ?? '{"specVersion":1,"name":"demo","commands":{}}';
  const contentBytes = new TextEncoder().encode(content);

  const manifest: PackageManifest = {
    manifestVersion: 1,
    name: options.name ?? "demo",
    version: options.version ?? "1.0.0",
    revision: "pending",
    specVersion: 1,
    decliEngine: ">=0.1.0",
    entry: "cli.json",
    files: [
      {
        path: "cli.json",
        size: contentBytes.byteLength,
        sha256: sha256Hex(contentBytes),
      },
    ],
    signatures: [],
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  const digest = manifestDigest(manifest);
  const signature = await crypto.subtle.sign(
    "Ed25519" as never,
    keyPair.privateKey,
    new TextEncoder().encode(digest) as never,
  );

  manifest.revision = digest;
  manifest.signatures = [
    {
      keyId,
      algorithm: "ed25519",
      value: Buffer.from(signature).toString("base64"),
    },
  ];

  const archive = new Bun.Archive(
    {
      "manifest.json": JSON.stringify(manifest),
      "cli.json": content,
    },
    { compress: "gzip" },
  );
  const bytes = new Uint8Array(await archive.bytes());

  return { bytes, manifest, digest, keyId, publicKey };
}
