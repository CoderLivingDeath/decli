import { describe, expect, test } from "bun:test";
import { loadConfig, parseStorage } from "../src/config";

const baseEnv = {
  DATABASE_URL: "postgres://registry@localhost/decli",
  DECLI_ADMIN_TOKEN: "admin-token",
};

describe("OIDC configuration", () => {
  test("treats blank settings as disabled", () => {
    expect(
      loadConfig({
        ...baseEnv,
        DECLI_OIDC_ISSUER: "",
        DECLI_OIDC_CLIENT_ID: " ",
      }).oidc,
    ).toBeUndefined();
  });

  test("requires issuer and client id together", () => {
    expect(() => loadConfig({ ...baseEnv, DECLI_OIDC_ISSUER: "https://idp.example.com" })).toThrow(
      "DECLI_OIDC_ISSUER and DECLI_OIDC_CLIENT_ID must be set together",
    );
  });
});

describe("storage configuration", () => {
  test("uses local storage by default", () => {
    expect(loadConfig(baseEnv).storage).toEqual({ kind: "local" });
  });

  test("parses S3 settings without exposing secrets", () => {
    const storage = parseStorage({
      DECLI_STORAGE: "s3",
      DECLI_S3_BUCKET: "decli-registry",
      DECLI_S3_ENDPOINT: "https://s3.example.com",
      DECLI_S3_REGION: "eu-central-1",
      DECLI_S3_ACCESS_KEY_ID: "access",
      DECLI_S3_SECRET_ACCESS_KEY: "super-secret",
      DECLI_S3_SESSION_TOKEN: "token",
    });

    expect(storage).toEqual({
      kind: "s3",
      bucket: "decli-registry",
      endpoint: "https://s3.example.com",
      region: "eu-central-1",
      accessKeyId: "access",
      secretAccessKey: "super-secret",
      sessionToken: "token",
    });
  });

  test("treats blank optional values as absent", () => {
    expect(
      parseStorage({
        DECLI_STORAGE: "s3",
        DECLI_S3_BUCKET: "decli-registry",
        DECLI_S3_ENDPOINT: "",
        DECLI_S3_REGION: " ",
        DECLI_S3_ACCESS_KEY_ID: "",
        DECLI_S3_SECRET_ACCESS_KEY: "",
      }),
    ).toEqual({ kind: "s3", bucket: "decli-registry" });
  });

  test("rejects unknown storage backends", () => {
    expect(() => parseStorage({ DECLI_STORAGE: "ftp" })).toThrow(
      "DECLI_STORAGE must be local or s3",
    );
  });

  test("requires a bucket for S3 without echoing credentials", () => {
    expect(() =>
      parseStorage({
        DECLI_STORAGE: "s3",
        DECLI_S3_SECRET_ACCESS_KEY: "super-secret",
      }),
    ).toThrow("missing required environment variable DECLI_S3_BUCKET");
    try {
      parseStorage({ DECLI_STORAGE: "s3", DECLI_S3_SECRET_ACCESS_KEY: "super-secret" });
    } catch (error) {
      expect(String(error)).not.toContain("super-secret");
    }
  });

  test("requires credentials to be set together", () => {
    expect(() =>
      parseStorage({ DECLI_STORAGE: "s3", DECLI_S3_BUCKET: "bucket", DECLI_S3_ACCESS_KEY_ID: "id" }),
    ).toThrow("DECLI_S3_ACCESS_KEY_ID and DECLI_S3_SECRET_ACCESS_KEY must be set together");
  });
});
