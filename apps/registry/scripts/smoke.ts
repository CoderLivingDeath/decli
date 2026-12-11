import { manifestDigest, sha256Hex } from "../src/crypto";
import type { PackageManifest } from "../src/package";

const baseUrl = process.env.DECLI_SMOKE_URL ?? "http://127.0.0.1:8080";
const adminToken = process.env.DECLI_ADMIN_TOKEN;
const keyFile = process.env.SMOKE_KEY_FILE ?? "/smoke-key.json";

if (!adminToken) {
  console.error("smoke: DECLI_ADMIN_TOKEN is required");
  process.exit(1);
}

function fail(check: string, detail: string): never {
  console.error(`smoke: ${check} failed: ${detail}`);
  process.exit(1);
}

async function request(check: string, url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    fail(check, error instanceof Error ? error.message : String(error));
  }
}

async function checkHealth(): Promise<void> {
  const health = await request("healthz", `${baseUrl}/healthz`);
  if (!health.ok) {
    fail("healthz", `status ${health.status}`);
  }
  const ready = await request("readyz", `${baseUrl}/readyz`);
  if (!ready.ok) {
    fail("readyz", `status ${ready.status} ${await ready.text()}`);
  }
  const ui = await request("ui", `${baseUrl}/ui`);
  if (!ui.ok) {
    fail("ui", `status ${ui.status}`);
  }
  const page = await ui.text();
  if (!page.includes("Catalogue")) {
    fail("ui", "catalogue page is missing");
  }
}

async function buildPackage(): Promise<{ bytes: Uint8Array; name: string; digest: string }> {
  const key = JSON.parse(await Bun.file(keyFile).text()) as {
    keyId: string;
    privateKey: string;
  };
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    Buffer.from(key.privateKey, "base64") as never,
    { name: "Ed25519" } as never,
    false,
    ["sign"] as never,
  );

  const name = `smoke-${Date.now()}`;
  const content = '{"specVersion":1,"name":"smoke","commands":{}}';
  const contentBytes = new TextEncoder().encode(content);

  const manifest: PackageManifest = {
    manifestVersion: 1,
    name,
    version: "0.0.1",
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
    createdAt: new Date().toISOString(),
  };

  const digest = manifestDigest(manifest);
  const signature = await crypto.subtle.sign(
    "Ed25519" as never,
    privateKey,
    new TextEncoder().encode(digest) as never,
  );
  manifest.revision = digest;
  manifest.signatures = [
    {
      keyId: key.keyId,
      algorithm: "ed25519",
      value: Buffer.from(signature).toString("base64"),
    },
  ];

  const archive = new Bun.Archive(
    { "manifest.json": JSON.stringify(manifest), "cli.json": content },
    { compress: "gzip" },
  );
  return { bytes: new Uint8Array(await archive.bytes()), name, digest };
}

async function publishAndSearch(): Promise<void> {
  const pkg = await buildPackage();
  const published = await request("publish", `${baseUrl}/v1/packages`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${adminToken}`,
      "content-type": "application/gzip",
    },
    body: pkg.bytes,
  });

  if (published.status !== 201) {
    fail("publish", `status ${published.status} ${await published.text()}`);
  }

  const search = await request(
    "search",
    `${baseUrl}/v1/packages?q=${encodeURIComponent(pkg.name)}`,
  );
  if (!search.ok) {
    fail("search", `status ${search.status}`);
  }
  const body = (await search.json()) as { packages?: Array<{ name?: string }> };
  if (!body.packages?.some((entry) => entry.name === pkg.name)) {
    fail("search", `published package ${pkg.name} was not found`);
  }

  const detail = await request(
    "detail",
    `${baseUrl}/v1/packages/${encodeURIComponent(pkg.name)}/0.0.1`,
  );
  if (!detail.ok) {
    fail("detail", `status ${detail.status}`);
  }

  const download = await request(
    "download",
    `${baseUrl}/v1/packages/${encodeURIComponent(pkg.name)}/0.0.1/download`,
  );
  if (!download.ok) {
    fail("download", `status ${download.status}`);
  }
  if (download.headers.get("x-decli-digest") !== pkg.digest) {
    fail("download", "digest header does not match the published manifest digest");
  }
  const downloaded = new Uint8Array(await download.arrayBuffer());
  if (
    downloaded.byteLength !== pkg.bytes.byteLength ||
    !downloaded.every((byte, index) => byte === pkg.bytes[index])
  ) {
    fail("download", "downloaded archive bytes differ from the published archive");
  }
}

await checkHealth();
await publishAndSearch();
console.log("smoke: ok");
