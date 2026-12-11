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
