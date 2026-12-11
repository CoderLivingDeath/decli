import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { createRegistryHandler } from "../src/app";
import { loadConfig, type RegistryConfig } from "../src/config";
import type { Database } from "../src/db";
import { createOidcProvider } from "../src/oidc";

const ISSUER = "https://idp.example.test";
const CLIENT_ID = "decli-registry";
const NOW = 1_700_000_000_000;

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function createIdp() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let kid = "key-1";
  let down = false;
  let fetches = 0;

  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    fetches += 1;
    if (down) {
      throw new Error("IdP unreachable");
    }
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({ issuer: ISSUER, jwks_uri: `${ISSUER}/jwks` });
    }
    if (url === `${ISSUER}/jwks`) {
      return Response.json({
        keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" }],
      });
    }
    return new Response("not found", { status: 404 });
  };

  function sign(claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
    const head = encode({ alg: "RS256", typ: "JWT", kid, ...header });
    const body = encode(claims);
    const input = `${head}.${body}`;
    const signature = createSign("RSA-SHA256").update(input).sign(privateKey).toString("base64url");
    return `${input}.${signature}`;
  }

  return {
    fetch: fetchImpl as typeof fetch,
    sign,
    get fetches() {
      return fetches;
    },
    rotate(next: string) {
      kid = next;
    },
    set down(value: boolean) {
      down = value;
    },
  };
}

function baseClaims(): Record<string, unknown> {
  return {
    iss: ISSUER,
    aud: CLIENT_ID,
    sub: "user-1",
    exp: NOW / 1000 + 300,
    iat: NOW / 1000,
  };
}

function provider(idp: ReturnType<typeof createIdp>, clock: () => number) {
  return createOidcProvider({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    fetch: idp.fetch,
    now: clock,
  });
}

describe("OIDC configuration", () => {
  const baseEnv = { DATABASE_URL: "postgres://localhost/decli", DECLI_ADMIN_TOKEN: "secret" };

  test("stays disabled without OIDC variables", () => {
    expect(loadConfig(baseEnv).oidc).toBeUndefined();
  });

  test("reads issuer, client, audience and permissions", () => {
    expect(
      loadConfig({
        ...baseEnv,
        DECLI_OIDC_ISSUER: ISSUER,
        DECLI_OIDC_CLIENT_ID: CLIENT_ID,
      }).oidc,
    ).toEqual({ issuer: ISSUER, clientId: CLIENT_ID, audience: CLIENT_ID, permissions: ["publish"] });

    expect(
      loadConfig({
        ...baseEnv,
        DECLI_OIDC_ISSUER: ISSUER,
        DECLI_OIDC_CLIENT_ID: CLIENT_ID,
        DECLI_OIDC_AUDIENCE: "registry",
        DECLI_OIDC_PERMISSIONS: "publish, admin",
      }).oidc,
    ).toEqual({ issuer: ISSUER, clientId: CLIENT_ID, audience: "registry", permissions: ["publish", "admin"] });
  });

  test("rejects a partial or invalid configuration", () => {
    expect(() => loadConfig({ ...baseEnv, DECLI_OIDC_ISSUER: ISSUER })).toThrow(
      "must be set together",
    );
    expect(() =>
      loadConfig({
        ...baseEnv,
        DECLI_OIDC_ISSUER: ISSUER,
        DECLI_OIDC_CLIENT_ID: CLIENT_ID,
        DECLI_OIDC_PERMISSIONS: "root",
      }),
    ).toThrow("must list publish and/or admin");
  });
});

describe("provider swap", () => {
  test("the handler uses the configured provider and keeps the same HTTP contract", async () => {
    const config: RegistryConfig = {
      databaseUrl: "postgres://localhost/decli",
      dataDir: ".",
      trustedKeys: {},
      port: 0,
      maxPackageBytes: 1024,
    };
    const handler = createRegistryHandler({
      sql: {} as Database,
      config,
      auth: {
        authenticate: async (authorization) =>
          authorization === "Bearer oidc-token" ? { id: "oidc:user", permissions: ["publish"] } : null,
      },
    });

    const forbidden = await handler(
      new Request("http://registry.test/v1/tokens", {
        method: "POST",
        headers: { authorization: "Bearer oidc-token" },
        body: "{}",
      }),
    );
    expect(forbidden.status).toBe(403);

    const unauthorized = await handler(
      new Request("http://registry.test/v1/packages", { method: "POST", body: "x" }),
    );
    expect(unauthorized.status).toBe(401);
  });
});

describe("OIDC provider", () => {
  test("accepts a signed token and maps it to an identity", async () => {
    const idp = createIdp();
    const auth = provider(idp, () => NOW);

    const token = await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`);
    expect(token).toEqual({ id: "oidc:user-1", permissions: ["publish"] });
  });

  test("rejects tokens with a wrong audience, issuer, algorithm or shape", async () => {
    const idp = createIdp();
    const auth = provider(idp, () => NOW);

    expect(await auth.authenticate(`Bearer ${idp.sign({ ...baseClaims(), aud: "other" })}`)).toBeNull();
    expect(await auth.authenticate(`Bearer ${idp.sign({ ...baseClaims(), iss: "https://evil.test" })}`)).toBeNull();
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims(), { alg: "none" })}`)).toBeNull();
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims(), { alg: "HS256" })}`)).toBeNull();
    expect(await auth.authenticate("Bearer not-a-jwt")).toBeNull();
    expect(await auth.authenticate(null)).toBeNull();
  });

  test("applies clock skew to exp and nbf", async () => {
    const idp = createIdp();
    const auth = provider(idp, () => NOW);

    const withinSkew = { ...baseClaims(), exp: NOW / 1000 - 30 };
    expect(await auth.authenticate(`Bearer ${idp.sign(withinSkew)}`)).not.toBeNull();

    const expired = { ...baseClaims(), exp: NOW / 1000 - 61 };
    expect(await auth.authenticate(`Bearer ${idp.sign(expired)}`)).toBeNull();

    const earlyNbf = { ...baseClaims(), nbf: NOW / 1000 + 30 };
    expect(await auth.authenticate(`Bearer ${idp.sign(earlyNbf)}`)).not.toBeNull();

    const tooEarly = { ...baseClaims(), nbf: NOW / 1000 + 61 };
    expect(await auth.authenticate(`Bearer ${idp.sign(tooEarly)}`)).toBeNull();
  });

  test("caches keys and refetches them after rotation", async () => {
    const idp = createIdp();
    let clock = NOW;
    const auth = provider(idp, () => clock);

    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).not.toBeNull();
    const initialFetches = idp.fetches;
    expect(initialFetches).toBeGreaterThan(0);

    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).not.toBeNull();
    expect(idp.fetches).toBe(initialFetches);

    idp.rotate("key-2");
    clock += 31_000;
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).not.toBeNull();
    expect(idp.fetches).toBeGreaterThan(initialFetches);
  });

  test("survives an unavailable IdP with warm keys and rejects without a usable cache", async () => {
    const idp = createIdp();
    let clock = NOW;
    const auth = provider(idp, () => clock);

    idp.down = true;
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).toBeNull();

    idp.down = false;
    clock += 31_000;
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).not.toBeNull();

    idp.down = true;
    clock += 1_000;
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).not.toBeNull();

    clock += 301_000;
    expect(await auth.authenticate(`Bearer ${idp.sign(baseClaims())}`)).toBeNull();
  });
});
