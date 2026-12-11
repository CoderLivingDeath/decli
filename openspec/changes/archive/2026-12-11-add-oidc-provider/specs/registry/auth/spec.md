# Spec Delta

## ADDED Requirements

### Requirement: OIDC provider configuration

The registry SHALL select the OIDC provider when both `DECLI_OIDC_ISSUER` and `DECLI_OIDC_CLIENT_ID` are configured, and SHALL keep the static API-token provider when neither is set. Configuring only one of the pair SHALL be a startup error. The expected audience SHALL default to the client id, and OIDC identities SHALL receive the permissions listed in `DECLI_OIDC_PERMISSIONS`, defaulting to `publish`. Unknown permission names SHALL be a startup error.

#### Scenario: Static tokens remain the default

- **WHEN** no OIDC variables are set
- **THEN** the registry authorizes requests with static API tokens exactly as before

#### Scenario: OIDC enabled

- **WHEN** the issuer and client id are set
- **THEN** requests are authorized by the OIDC provider using the same bearer header

#### Scenario: Partial configuration

- **WHEN** only the issuer or only the client id is set
- **THEN** startup fails with a configuration error

### Requirement: OIDC token validation

The OIDC provider SHALL accept only tokens signed with an asymmetric algorithm whose key is published by the configured issuer. It SHALL require the issuer claim to equal the configured issuer, the audience claim to contain the expected audience, a non-empty subject and a numeric expiry, and SHALL reject `none`, shared-secret and malformed tokens. Expired tokens, tokens not yet valid and tokens issued in the future SHALL be rejected with a clock skew of 60 seconds.

#### Scenario: Valid token

- **WHEN** a token is signed by the issuer's key and carries the expected issuer, audience, subject and unexpired lifetime
- **THEN** the provider returns an identity with the configured permissions

#### Scenario: Wrong audience

- **WHEN** the audience claim does not contain the expected audience
- **THEN** the request is unauthorized

#### Scenario: Unsigned or symmetrically signed token

- **WHEN** the token uses `none` or an HMAC algorithm
- **THEN** the request is unauthorized

#### Scenario: Clock skew

- **WHEN** a token expired or becomes valid within 59 seconds of the current time
- **THEN** it is accepted; beyond that window it is rejected

### Requirement: OIDC key cache and IdP availability

The provider SHALL cache the issuer's discovery document and JWKS for a bounded lifetime, refetch keys on an unknown key identifier at most once every 30 seconds, and continue to validate with an unexpired cache while the IdP is unreachable. It SHALL fail closed with an authorization error when no unexpired key is available. Fetch failures, tokens and key material SHALL NOT be written to logs or responses.

#### Scenario: Key rotation

- **WHEN** the issuer publishes a new key identifier and the cache is due or the identifier is unknown
- **THEN** the provider refreshes the key set and accepts subsequently signed tokens

#### Scenario: Cached keys

- **WHEN** a token is validated twice within the cache lifetime
- **THEN** the second validation does not fetch from the IdP

#### Scenario: IdP unavailable

- **WHEN** the IdP cannot be reached and the cache has expired
- **THEN** requests are unauthorized instead of failing with an internal error or leaking details
