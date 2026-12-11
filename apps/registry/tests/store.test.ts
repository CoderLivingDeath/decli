import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { archiveManifestDigest } from "../src/package";
import { blobPath, createArchiveStorage, s3BlobKey } from "../src/store";
import { createSignedPackage } from "./fixtures";
import { startS3Stub } from "./s3-stub";

const bytes = new Uint8Array([1, 2, 3, 4]);

describe("archive storage", () => {
  test("saves and reads local archives by default", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "decli-store-"));
    try {
      const storage = createArchiveStorage(dataDir);
      const locator = await storage.save("local-digest", bytes);

      expect(locator).toBe(blobPath(dataDir, "local-digest"));
      expect(await storage.read(locator)).toEqual(bytes);
      expect(await storage.canWrite()).toBe(true);
      expect(await storage.read(blobPath(dataDir, "missing"))).toBeNull();
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  test("saves and reads archives in S3-compatible storage", async () => {
    const stub = startS3Stub();
    const dataDir = await mkdtemp(join(tmpdir(), "decli-store-"));
    try {
      const storage = createArchiveStorage(dataDir, {
        kind: "s3",
        bucket: stub.bucket,
        endpoint: stub.endpoint,
        region: "us-east-1",
        accessKeyId: "test-id",
        secretAccessKey: "test-secret",
      });

      const locator = await storage.save("s3-digest", bytes);
      expect(locator).toBe(`s3://${stub.bucket}/${s3BlobKey("s3-digest")}`);
      expect(stub.objects.get(s3BlobKey("s3-digest"))).toEqual(bytes);
      expect(await storage.read(locator)).toEqual(bytes);
      expect(await storage.read(`s3://${stub.bucket}/${s3BlobKey("missing")}`)).toBeNull();
      expect(await storage.canWrite()).toBe(true);
    } finally {
      stub.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  test("reads local archives after switching to S3", async () => {
    const stub = startS3Stub();
    const dataDir = await mkdtemp(join(tmpdir(), "decli-store-"));
    try {
      const localPath = await createArchiveStorage(dataDir).save("legacy-digest", bytes);
      const storage = createArchiveStorage(dataDir, {
        kind: "s3",
        bucket: stub.bucket,
        endpoint: stub.endpoint,
        region: "us-east-1",
        accessKeyId: "test-id",
        secretAccessKey: "test-secret",
      });

      expect(await storage.read(localPath)).toEqual(bytes);
    } finally {
      stub.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  test("computes the stored archive manifest digest", async () => {
    const fixture = await createSignedPackage();
    expect(await archiveManifestDigest(fixture.bytes)).toBe(fixture.digest);
  });
});
