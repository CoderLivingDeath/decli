# Tasks

## 1. Provider interface

- [x] 1.1 Add `AuthProvider` to `apps/registry/src/auth.ts` and a `createTokenProvider(sql)` adapter around the existing static-token lookup.
- [x] 1.2 Route the HTTP handler and web session/login through the configured provider; keep static tokens as the default.

## 2. OIDC provider

- [x] 2.1 Validate JWT signatures for RS/PS/ES algorithms against a discovered JWKS; reject `none`, HMAC and malformed tokens.
- [x] 2.2 Check issuer, audience, mandatory `exp`, and `nbf`/`iat` with a 60-second clock skew; map `sub` to an identity with configured permissions.
- [x] 2.3 Cache discovery and keys with a TTL, refetch on an unknown `kid` at most every 30 seconds, keep an unexpired cache during an outage, and fail closed otherwise.
- [x] 2.4 Add `DECLI_OIDC_ISSUER`, `DECLI_OIDC_CLIENT_ID`, `DECLI_OIDC_AUDIENCE` and `DECLI_OIDC_PERMISSIONS` to `config.ts`, the Compose environment and the deployment docs.

## 3. Verification

- [x] 3.1 Add offline tests with a stub IdP and generated RSA keys: valid token, issuer/audience/algorithm rejection, clock skew, key rotation, cache reuse and outage behaviour.
- [x] 3.2 Verify the default token provider still authorizes existing requests and a substitute provider keeps the `401`/`403` HTTP contract.
- [x] 3.3 Run `bun x tsc --noEmit`, `bun test tests`, `bun run validate:examples` and `bun test apps/registry/tests`.
- [x] 3.4 Remote verification on `myContabo-1` from an isolated `/tmp` checkout and a throwaway PostgreSQL container, without touching the production `/root/decli-ui` stack: typecheck, 579 repository tests, 4 example configs and all 43 registry tests passed.
