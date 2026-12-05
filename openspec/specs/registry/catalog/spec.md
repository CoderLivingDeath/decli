# registry/catalog Specification

## Purpose

Defines the registry catalogue that lets clients discover packages and resolve versions to immutable, verifiable publication metadata.

## Requirements

### Requirement: Package listing and search
The registry SHALL expose a catalogue of published package names with descriptions and latest resolvable version metadata. Search SHALL match package names case-insensitively and MAY match descriptions.

#### Scenario: Search by name
- **WHEN** a client searches for `inf`
- **THEN** packages whose names contain that substring are returned

#### Scenario: Empty result
- **WHEN** a search matches no package
- **THEN** the registry returns an empty result rather than an error

### Requirement: Version metadata
For each package version the registry SHALL expose the version, manifest digest, revision, publication time and signature presence. This metadata SHALL be immutable once published.

#### Scenario: Version details
- **WHEN** a client requests metadata for `infra@1.2.0`
- **THEN** it receives the recorded digest and revision for that version

#### Scenario: Metadata does not change
- **WHEN** a later version of the same package is published
- **THEN** the metadata returned for `1.2.0` is unchanged

### Requirement: Version resolution
The registry SHALL resolve an exact `name@version` to a concrete manifest digest. It SHALL resolve `latest` to the highest published non-prerelease version permitted by the current visibility rules at query time and SHALL return that concrete digest to the client.

#### Scenario: Exact version resolves
- **WHEN** a client requests `infra@1.2.0`
- **THEN** the response identifies the digest recorded for `1.2.0`

#### Scenario: Latest resolves to concrete digest
- **WHEN** a client requests `latest` and a newer version is published afterwards
- **THEN** the client still installs the digest it received from the earlier resolution

### Requirement: Missing package and version
A request for an unknown package or version SHALL return a not-found result that names the requested reference and does not create an empty record.

#### Scenario: Unknown package
- **WHEN** a client requests `missing-package`
- **THEN** the registry reports not found and the catalogue is unchanged

#### Scenario: Unknown version of known package
- **WHEN** a client requests `infra@9.9.9`
- **THEN** the registry reports not found specifically for that version
