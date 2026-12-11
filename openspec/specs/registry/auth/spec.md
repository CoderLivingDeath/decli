# registry/auth Specification

## Purpose

Defines how publishers authenticate with a registry, where credentials live locally, and which registry operations require authorization.

## Requirements

### Requirement: Token login and logout
`decli login <registry>` SHALL establish an API token for the configured registry and persist it for later requests; with the default provider the token is issued by an administrator and supplied by the user at login. `decli logout <registry>` SHALL remove the stored token for that registry.

#### Scenario: Login stores token
- **WHEN** the user logs in successfully to `internal`
- **THEN** subsequent publish requests to that registry use the stored token without re-entering credentials

#### Scenario: Logout removes token
- **WHEN** the user logs out of `internal`
- **THEN** later publish attempts fail as unauthenticated until a new login

### Requirement: Credential storage
Registry tokens SHALL be stored outside project directories, SHALL NOT be written to package files, logs, help output or error messages, and SHALL be associated with a registry URL.

#### Scenario: Token not logged
- **WHEN** an authenticated publish fails and prints an error
- **THEN** the error does not contain the token value

#### Scenario: Project files unaffected
- **WHEN** the user logs in while working in a project
- **THEN** no token is written into that project's files

### Requirement: Authorization for publishing
The registry SHALL require a valid token for publish operations and SHALL reject missing, invalid, expired or revoked tokens with an authorization error. Public catalogue reads SHALL NOT require a token.

#### Scenario: Publish without token
- **WHEN** an unauthenticated client submits a publication
- **THEN** the registry rejects it and no version is created

#### Scenario: Public search
- **WHEN** an unauthenticated client searches the catalogue
- **THEN** public packages are returned normally

### Requirement: Authentication errors
An authentication failure SHALL be distinguishable from transport and not-found errors and SHALL not reveal whether a token exists for another registry.

#### Scenario: Expired or revoked token
- **WHEN** a stored token has expired or has been revoked
- **THEN** the client reports an authentication error and keeps the token for explicit re-login or removal

#### Scenario: Wrong registry
- **WHEN** a token for one registry is used against another
- **THEN** authorization fails without disclosing the original registry's identity

### Requirement: Pluggable authentication provider
The registry SHALL authorize requests through a provider interface that resolves presented credentials into an identity and permissions. The default provider SHALL validate static API tokens, and another provider SHALL be addable without changing the client request format.

#### Scenario: Default token provider
- **WHEN** a request presents a valid API token with publish permission
- **THEN** the provider returns an identity and the request is authorized

#### Scenario: Provider replacement
- **WHEN** the registry is configured with a different authentication provider
- **THEN** clients still send the same login and publish requests

#### Scenario: Unknown credential
- **WHEN** the provider cannot resolve the presented credential
- **THEN** the request is rejected as unauthorized

### Requirement: API token issuance
The registry SHALL let an administrator issue a named token with explicit permissions and SHALL display the token value only once. The server SHALL store only a hash of the token, and SHALL allow the token to be revoked.

#### Scenario: Token shown once
- **WHEN** an administrator creates a token
- **THEN** the value is displayed once and cannot be retrieved again

#### Scenario: Revoked token stops working
- **WHEN** an issued token is revoked
- **THEN** later requests using it are unauthorized

#### Scenario: Stored form is hashed
- **WHEN** the registry persists a token
- **THEN** the stored value is a hash, not the original token

### Requirement: Permission groups
The registry SHALL support named permission groups with `publish` and/or `admin` permissions and SHALL allow an administrator to create groups and assign or remove them from tokens. A token's effective permissions SHALL be the union of its legacy permissions and the permissions of every assigned group, and publish, admin and visibility checks SHALL use that union. Group management SHALL require the `admin` permission.

#### Scenario: Effective permissions from a group
- **WHEN** a token without legacy permissions is assigned to a group with the publish permission
- **THEN** publish requests using that token are authorized

#### Scenario: Group management requires admin
- **WHEN** a token without the admin permission calls a group management endpoint
- **THEN** the registry returns `403` and no group changes

#### Scenario: Revoked token with groups
- **WHEN** a token that has groups is revoked
- **THEN** later requests using it are unauthorized

#### Scenario: Bootstrap group is idempotent
- **WHEN** the registry starts with `DECLI_ADMIN_TOKEN`
- **THEN** the bootstrap token belongs to a group with publish and admin permissions, and a repeated startup does not duplicate the assignment

### Requirement: Bearer token authentication
Publishing requests SHALL authenticate with `Authorization: Bearer <token>`. The registry SHALL compare a hash of the presented token with stored hashes. Missing or unknown tokens SHALL return `401`; a valid token without publish permission SHALL return `403`. Catalogue reads SHALL remain public.

#### Scenario: Missing token
- **WHEN** a publish request has no Authorization header
- **THEN** the registry returns `401` and stores nothing

#### Scenario: Unknown token
- **WHEN** a publish request presents a token that is not stored
- **THEN** the registry returns `401`

#### Scenario: Insufficient permission
- **WHEN** a valid token lacks the publish permission
- **THEN** the registry returns `403`

#### Scenario: Public catalogue
- **WHEN** an unauthenticated client reads the catalogue
- **THEN** the request succeeds

### Requirement: Bootstrap administrator token
On startup the registry SHALL read `DECLI_ADMIN_TOKEN` and ensure a publish-capable administrator token exists whose stored form is a hash. Repeated startups with the same value SHALL be idempotent, and the token SHALL NOT appear in logs or responses.

#### Scenario: First startup
- **WHEN** the registry starts with a non-empty `DECLI_ADMIN_TOKEN`
- **THEN** a publish-capable token record exists and the raw value is not stored

#### Scenario: Restart is idempotent
- **WHEN** the registry restarts with the same administrator token
- **THEN** no duplicate token record is created

#### Scenario: Token is not logged
- **WHEN** the registry starts and handles requests
- **THEN** logs and error responses contain no raw administrator token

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
