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
