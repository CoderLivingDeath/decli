# Spec Delta

## ADDED Requirements

### Requirement: HTTP publish endpoint
The registry SHALL accept `POST /v1/packages` with a `tar.gz` package body and a bearer token. On success it SHALL return `201` with `{name, version, digest, revision}`. A duplicate `name@version` SHALL return `409`; a malformed archive or manifest SHALL return `400`.

#### Scenario: Successful publish
- **WHEN** an authorized publisher posts a valid package archive
- **THEN** the registry stores it and returns `201` with the version and digest

#### Scenario: Duplicate version
- **WHEN** the same `name@version` is published twice
- **THEN** the second request returns `409` and the original publication is unchanged

#### Scenario: Malformed body
- **WHEN** the body is not a readable `tar.gz` or has no root `manifest.json`
- **THEN** the registry returns `400` and stores nothing

### Requirement: Server-side package verification
Before accepting a publication the registry SHALL verify the manifest's required fields, every declared file digest, the manifest digest and at least one Ed25519 signature against a configured trusted key. A failed check SHALL return `422` and SHALL leave the catalogue unchanged.

#### Scenario: File digest mismatch
- **WHEN** a file's bytes do not match its declared SHA-256 digest
- **THEN** the publication is rejected with `422`

#### Scenario: Invalid signature
- **WHEN** the manifest signature does not verify against a trusted key
- **THEN** the publication is rejected with `422`

#### Scenario: Atomic storage
- **WHEN** verification fails after the archive was received
- **THEN** no package, version or blob becomes visible to clients
