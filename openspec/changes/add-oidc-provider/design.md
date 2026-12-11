# Design

## Provider boundary

`AuthProvider.authenticate(authorization)` resolves the request header into `AuthToken | null`. The handler and web UI depend only on that interface; `createTokenProvider(sql)` keeps the existing static-token lookup as the default, and `createOidcProvider(options)` is selected at startup when OIDC variables are set. Both providers use the same bearer header, so the HTTP contract does not change.

## Token validation

Only asymmetric algorithms are accepted (RS/PS/ES family); `none` and HMAC are rejected. The provider verifies the signature with a public key built from the JWKS, then checks `iss` equality, `aud` membership, and mandatory `exp` with a 60-second clock skew; `nbf` and `iat` in the future beyond the skew are rejected. The identity is `oidc:<sub>` with configured permissions (default `publish`). Invalid tokens and validation errors return `null`, which the handler maps to the existing `401`.

## Key cache and IdP outage

Discovery and JWKS responses are cached for 300 seconds. An unknown `kid` triggers a refetch, throttled to one attempt per 30 seconds to avoid hammering the IdP. If a refresh fails while an unexpired cache exists, cached keys continue to work; once the cache expires or the IdP never answered, authentication fails closed with `401`. Errors and tokens are never logged.

## Tests

A stub `fetch` serves discovery and JWKS for a generated RSA key and signs tokens in-process, so the suite stays offline. Cases cover a valid token, issuer/audience/algorithm rejection, clock skew, rotation-triggered refetch, cache reuse, and IdP outage with and without warm keys. A handler test passes a substitute provider and asserts the unchanged `401`/`403` responses.
