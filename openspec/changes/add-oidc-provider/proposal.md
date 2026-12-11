# Proposal

## Why

ADR-0008 deferred OIDC/SSO after the stage-02 MVP but required registry authorization to go through a provider interface so another provider could be added without changing the client request format. That interface exists only as a direct `authenticate(sql, authorization)` call: there is no explicit provider contract, and no second implementation proves the swap works. This change adds an OIDC provider behind the same bearer-token request format, with local key caching and tests that never touch the network.

## What Changes

- Introduce the explicit `AuthProvider` interface in `apps/registry/src/auth.ts` and a default token provider that wraps the existing static API-token lookup.
- Add an OIDC provider in `apps/registry/src/oidc.ts`: validate a JWT signature against the issuer's JWKS, check issuer, audience, expiry and not-before with clock skew, and map the subject to an identity with configured permissions.
- Cache the discovered JWKS with a TTL and a throttled refetch on key rotation; keep serving an unexpired cache when the IdP is unreachable and reject otherwise.
- Configure the provider with `DECLI_OIDC_ISSUER`, `DECLI_OIDC_CLIENT_ID`, optional `DECLI_OIDC_AUDIENCE` and `DECLI_OIDC_PERMISSIONS`; leave static API tokens as the default.
- Cover the provider with offline tests using a stub HTTP IdP and generated RSA keys.

**Out of scope:** browser login UI, device flow, client-side `login`/`publish` changes, RBAC claim mapping beyond explicit permissions, token introspection, and provider-specific SDKs or dependencies.

## Impact

- Affected specs: `registry/auth`.
- Affected code: `apps/registry/src/auth.ts`, `apps/registry/src/oidc.ts`, `apps/registry/src/config.ts`, handler and web wiring, deployment environment.
- The client keeps sending `Authorization: Bearer <token>`; the OIDC access token takes the place of an API token.
