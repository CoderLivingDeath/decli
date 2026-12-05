# registry/publishing Specification

## Purpose

Defines how packages enter the registry: who may publish, which checks run before a version becomes visible, and how published versions stay immutable.

## Requirements

### Requirement: Publish submission
`decli publish` SHALL submit the package archive, its manifest and the publisher's credentials. The registry SHALL reject a submission that lacks a manifest or declares an unsupported manifest version.

#### Scenario: Publish a valid archive
- **WHEN** an authenticated publisher submits a valid archive
- **THEN** the registry records the package and reports the published version

#### Scenario: Manifest missing
- **WHEN** the submission has no root manifest
- **THEN** publishing fails and no version is created

### Requirement: Integrity verification
The registry SHALL recompute file and manifest digests and SHALL verify the declared signature before accepting a publication. A mismatch SHALL reject the submission.

#### Scenario: Tampered archive
- **WHEN** an uploaded file digest differs from the manifest
- **THEN** the registry rejects the publication and reports the failing file

#### Scenario: Invalid signature
- **WHEN** a manifest carries a signature that does not verify against a trusted key
- **THEN** the publication is rejected

### Requirement: Immutable versions
A published `name@version` SHALL NOT be replaced or deleted. Publishing an existing version SHALL be rejected even if the new content has a different digest.

#### Scenario: Duplicate version
- **WHEN** a publisher submits `infra@1.2.0` after that version exists
- **THEN** the registry rejects the request and keeps the original publication

#### Scenario: Re-publish requires a new version
- **WHEN** a publisher needs to change content already released as `1.2.0`
- **THEN** they must publish a new version

### Requirement: Atomic publication
A version SHALL become visible only after all checks pass and its metadata is stored. A failed publication SHALL leave the catalogue and version list unchanged.

#### Scenario: Failure during storage
- **WHEN** storing the archive fails after validation
- **THEN** the version is not listed and clients cannot resolve it

#### Scenario: Partial package is not visible
- **WHEN** a publisher submits the same archive again after a failed publication
- **THEN** clients see either the complete previous state or the complete published version

#### Scenario: Success is immediately resolvable
- **WHEN** a publication reports success and a client resolves that version immediately afterwards
- **THEN** the published digest is returned

### Requirement: Concurrent publication safety
Concurrent publications of the same `name@version` SHALL result in exactly one accepted publication. Other attempts SHALL receive a duplicate-version rejection, and the catalogue SHALL retain exactly one revision for that version.

#### Scenario: Same version published concurrently
- **WHEN** two authenticated publishers submit the same version at the same time
- **THEN** one succeeds and the other is rejected as a duplicate

#### Scenario: Different versions published concurrently
- **WHEN** two publishers submit different versions of the same package concurrently
- **THEN** both publications succeed independently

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
