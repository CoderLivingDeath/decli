import { describe, expect, test } from "bun:test";
import { channelOf, highestVersion } from "../src/catalog";
import { manifestDigest, sha256Hex } from "../src/crypto";
import { hashToken, normalizeGroupName, normalizePermissions } from "../src/auth";
import { parseManifest, verifyPackage } from "../src/package";
import type { PackageManifest } from "../src/package";
import { createSignedPackage } from "./fixtures";

describe("release channels", () => {
  test("derives channels from versions and resolves each channel", () => {
    expect(channelOf("1.2.0")).toBe("stable");
    expect(channelOf("2.0.0-beta.1")).toBe("beta");
    expect(channelOf("1.2.0+build-1")).toBe("stable");

    const versions = [
      { version: "1.1.0", channel: "stable" as const },
      { version: "1.2.0", channel: "stable" as const },
      { version: "2.0.0-beta.1", channel: "beta" as const },
    ];
    expect(highestVersion(versions, "stable")).toBe("1.2.0");
    expect(highestVersion(versions, "beta")).toBe("2.0.0-beta.1");
    expect(highestVersion(versions)).toBe("1.2.0");
  });
});

describe("canonical manifest digest", () => {
  test("ignores key order, signatures and revision", () => {
    const base: PackageManifest = {
      manifestVersion: 1,
      name: "demo",
      version: "1.0.0",
      revision: "one",
      specVersion: 1,
      decliEngine: ">=0.1.0",
      entry: "cli.json",
      files: [{ path: "cli.json", size: 2, sha256: sha256Hex("{}") }],
      signatures: [],
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    const reordered: PackageManifest = {
      createdAt: "2026-01-01T00:00:00.000Z",
      signatures: [{ keyId: "x", algorithm: "ed25519", value: "x" }],
      files: [{ sha256: sha256Hex("{}"), size: 2, path: "cli.json" }],
      entry: "cli.json",
      decliEngine: ">=0.1.0",
      specVersion: 1,
      revision: "two",
      version: "1.0.0",
      name: "demo",
      manifestVersion: 1,
    };

    expect(manifestDigest(base)).toBe(manifestDigest(reordered));
  });
});

describe("token hashing", () => {
  test("is deterministic and does not expose the token", () => {
    expect(hashToken("secret")).toBe(hashToken("secret"));
    expect(hashToken("secret")).not.toContain("secret");
  });
});

describe("token permissions", () => {
  test("accepts declared permissions once and rejects unknown shapes", () => {
    expect(normalizePermissions(["publish"])).toEqual(["publish"]);
    expect(normalizePermissions(["admin", "publish", "admin"])).toEqual(["admin", "publish"]);
    expect(normalizePermissions([])).toBeNull();
    expect(normalizePermissions("publish")).toBeNull();
    expect(normalizePermissions(["root"])).toBeNull();
    expect(normalizePermissions(["publish", 1])).toBeNull();
  });
});

describe("group names", () => {
  test("trims valid names and rejects unsafe shapes", () => {
    expect(normalizeGroupName(" publishers ")).toBe("publishers");
    expect(normalizeGroupName("ci-2")).toBe("ci-2");
    expect(normalizeGroupName("")).toBeNull();
    expect(normalizeGroupName("two words")).toBeNull();
    expect(normalizeGroupName("../admin")).toBeNull();
    expect(normalizeGroupName("a".repeat(65))).toBeNull();
    expect(normalizeGroupName(1)).toBeNull();
  });
});

describe("manifest validation", () => {
  test("rejects unsafe file paths", () => {
    expect(() =>
      parseManifest({
        manifestVersion: 1,
        name: "demo",
        version: "1.0.0",
        revision: "x",
        specVersion: 1,
        decliEngine: ">=0.1.0",
        entry: "cli.json",
        files: [{ path: "../escape", size: 1, sha256: "0".repeat(64) }],
        signatures: [{ keyId: "k", algorithm: "ed25519", value: "x" }],
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toThrow("unsafe archive path");
  });
});

describe("package verification", () => {
  test("accepts a valid signed archive", async () => {
    const fixture = await createSignedPackage();
    const verified = await verifyPackage(fixture.bytes, {
      [fixture.keyId]: fixture.publicKey,
    });
    expect(verified.digest).toBe(fixture.digest);
    expect(verified.revision).toBe(fixture.digest);
  });

  test("rejects an unknown signing key", async () => {
    const fixture = await createSignedPackage();
    await expect(verifyPackage(fixture.bytes, {})).rejects.toThrow(
      "no trusted signature verifies the manifest digest",
    );
  });

  test("rejects an archive without a root manifest", async () => {
    const archive = new Bun.Archive({ "cli.json": "{}" }, { compress: "gzip" });
    const bytes = new Uint8Array(await archive.bytes());
    await expect(verifyPackage(bytes, {})).rejects.toThrow("archive has no root manifest.json");
  });

  test("rejects a file digest mismatch", async () => {
    const content = "hello";
    const contentBytes = new TextEncoder().encode(content);
    const manifest = {
      manifestVersion: 1,
      name: "demo",
      version: "1.0.0",
      revision: "pending",
      specVersion: 1,
      decliEngine: ">=0.1.0",
      entry: "cli.json",
      files: [{ path: "cli.json", size: contentBytes.byteLength, sha256: sha256Hex("other") }],
      signatures: [{ keyId: "test-key", algorithm: "ed25519", value: Buffer.alloc(64).toString("base64") }],
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const archive = new Bun.Archive(
      { "manifest.json": JSON.stringify(manifest), "cli.json": content },
      { compress: "gzip" },
    );
    const bytes = new Uint8Array(await archive.bytes());
    await expect(verifyPackage(bytes, {})).rejects.toThrow("digest does not match the manifest");
  });
});
