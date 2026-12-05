# Spec Delta

## ADDED Requirements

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
