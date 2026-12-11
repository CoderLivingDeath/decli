import {
  constants,
  createPublicKey,
  verify as verifySignature,
  type KeyObject,
} from "node:crypto";
import type { AuthProvider, AuthToken } from "./auth";

const DEFAULT_CLOCK_SKEW_SECONDS = 60;
const DEFAULT_KEY_CACHE_SECONDS = 300;
const MIN_REFRESH_MS = 30_000;
const FETCH_TIMEOUT_MS = 5_000;

export interface OidcOptions {
  issuer: string;
  clientId: string;
  audience?: string;
  permissions?: string[];
  clockSkewSeconds?: number;
  keyCacheSeconds?: number;
  jwksUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface JwtClaims {
  iss?: unknown;
  sub?: unknown;
  aud?: unknown;
  exp?: unknown;
  nbf?: unknown;
  iat?: unknown;
}

interface JwtAlgorithm {
  hash: string;
  padding?: number;
  dsaEncoding?: "ieee-p1363";
}

// Only asymmetric algorithms are accepted; "none" and shared secrets are never valid.
const ALGORITHMS: Record<string, JwtAlgorithm> = {
  RS256: { hash: "sha256" },
  RS384: { hash: "sha384" },
  RS512: { hash: "sha512" },
  PS256: { hash: "sha256", padding: constants.RSA_PKCS1_PSS_PADDING },
  PS384: { hash: "sha384", padding: constants.RSA_PKCS1_PSS_PADDING },
  PS512: { hash: "sha512", padding: constants.RSA_PKCS1_PSS_PADDING },
  ES256: { hash: "sha256", dsaEncoding: "ieee-p1363" },
  ES384: { hash: "sha384", dsaEncoding: "ieee-p1363" },
  ES512: { hash: "sha512", dsaEncoding: "ieee-p1363" },
};

function decodePart<T>(part: string | undefined): T | null {
  if (part === undefined || part.length === 0) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

function tokenKeyId(header: JwtHeader): string | null {
  return typeof header.kid === "string" && header.kid.length > 0 ? header.kid : null;
}

export function createOidcProvider(options: OidcOptions): AuthProvider {
  if (options.issuer.trim() === "" || options.clientId.trim() === "") {
    throw new Error("OIDC issuer and client id are required");
  }

  const issuer = options.issuer.replace(/\/+$/, "");
  const audience = options.audience ?? options.clientId;
  const permissions = options.permissions ?? ["publish"];
  const clockSkew = options.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS;
  const keyCacheMs = (options.keyCacheSeconds ?? DEFAULT_KEY_CACHE_SECONDS) * 1000;
  const http = options.fetch ?? fetch;
  const now = options.now ?? Date.now;

  let jwksUrl = options.jwksUrl;
  let keys = new Map<string, KeyObject>();
  let keysExpireAt = 0;
  let lastFetch = 0;

  async function getJson(url: string): Promise<unknown> {
    const response = await http(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`OIDC endpoint returned ${response.status}`);
    }
    return response.json();
  }

  function parseKeys(data: unknown): Map<string, KeyObject> {
    const parsed = new Map<string, KeyObject>();
    const list =
      typeof data === "object" && data !== null ? (data as { keys?: unknown }).keys : undefined;
    if (!Array.isArray(list)) {
      return parsed;
    }
    for (const item of list) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const jwk = item as Record<string, unknown>;
      if (typeof jwk.kid !== "string" || (jwk.use !== undefined && jwk.use !== "sig")) {
        continue;
      }
      try {
        parsed.set(jwk.kid, createPublicKey({ key: jwk as never, format: "jwk" }));
      } catch {
        // Ignore malformed keys; a single bad JWK must not break the key set.
      }
    }
    return parsed;
  }

  async function refresh(): Promise<void> {
    const stamp = now();
    if (stamp - lastFetch < MIN_REFRESH_MS) {
      return;
    }
    lastFetch = stamp;
    try {
      if (jwksUrl === undefined) {
        const metadata = await getJson(`${issuer}/.well-known/openid-configuration`);
        const uri =
          typeof metadata === "object" && metadata !== null
            ? (metadata as { jwks_uri?: unknown }).jwks_uri
            : undefined;
        if (typeof uri !== "string" || uri.length === 0) {
          return;
        }
        jwksUrl = uri;
      }
      const parsed = parseKeys(await getJson(jwksUrl));
      if (parsed.size > 0) {
        keys = parsed;
        keysExpireAt = now() + keyCacheMs;
      }
    } catch {
      // Keep the previous keys; an unreachable IdP must not throw or leak details.
    }
  }

  async function getKey(kid: string | null): Promise<KeyObject | null> {
    if (now() >= keysExpireAt || (kid !== null && !keys.has(kid))) {
      await refresh();
    }
    if (now() >= keysExpireAt) {
      return null;
    }
    if (kid !== null) {
      return keys.get(kid) ?? null;
    }
    return keys.size === 1 ? ([...keys.values()][0] ?? null) : null;
  }

  function claimsValid(claims: JwtClaims, seconds: number): claims is JwtClaims & { sub: string } {
    if (claims.iss !== issuer) {
      return false;
    }
    if (typeof claims.sub !== "string" || claims.sub.length === 0) {
      return false;
    }
    const audiences =
      typeof claims.aud === "string"
        ? [claims.aud]
        : Array.isArray(claims.aud)
          ? claims.aud.filter((value): value is string => typeof value === "string")
          : [];
    if (!audiences.includes(audience)) {
      return false;
    }
    if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) {
      return false;
    }
    if (seconds >= claims.exp + clockSkew) {
      return false;
    }
    if (typeof claims.nbf === "number" && claims.nbf > seconds + clockSkew) {
      return false;
    }
    if (typeof claims.iat === "number" && claims.iat > seconds + clockSkew) {
      return false;
    }
    return true;
  }

  return {
    async authenticate(authorization: string | null): Promise<AuthToken | null> {
      if (authorization === null) {
        return null;
      }
      const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
      if (match === null) {
        return null;
      }
      const parts = match[1]!.trim().split(".");
      if (parts.length !== 3) {
        return null;
      }
      const header = decodePart<JwtHeader>(parts[0]);
      const claims = decodePart<JwtClaims>(parts[1]);
      if (header === null || claims === null) {
        return null;
      }
      const algorithm =
        typeof header.alg === "string" ? ALGORITHMS[header.alg] : undefined;
      if (algorithm === undefined) {
        return null;
      }
      const key = await getKey(tokenKeyId(header));
      if (key === null) {
        return null;
      }

      const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
      const signature = Buffer.from(parts[2]!, "base64url");
      try {
        const verified = verifySignature(
          algorithm.hash,
          signingInput,
          {
            key,
            ...(algorithm.padding === undefined
              ? {}
              : {
                  padding: algorithm.padding,
                  saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
                }),
            ...(algorithm.dsaEncoding === undefined ? {} : { dsaEncoding: algorithm.dsaEncoding }),
          },
          signature,
        );
        if (!verified) {
          return null;
        }
      } catch {
        return null;
      }

      if (!claimsValid(claims, now() / 1000)) {
        return null;
      }
      return { id: `oidc:${claims.sub}`, permissions: [...permissions] };
    },
  };
}
