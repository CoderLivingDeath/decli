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

For each package version the registry SHALL expose the version, release channel, manifest digest, revision, publication time and signature presence. The release channel SHALL be `stable` or `beta` and SHALL be derived from the version: a prerelease suffix makes the version `beta`, otherwise it is `stable`. This metadata SHALL be immutable once published.

#### Scenario: Version details

- **WHEN** a client requests metadata for `infra@1.2.0`
- **THEN** it receives the recorded digest, revision and channel `stable` for that version

#### Scenario: Prerelease channel

- **WHEN** `infra@2.0.0-beta.1` is published
- **THEN** its metadata reports channel `beta`

#### Scenario: Metadata does not change

- **WHEN** a later version of the same package is published
- **THEN** the metadata returned for `1.2.0` is unchanged

### Requirement: Version resolution

The registry SHALL resolve an exact `name@version` to a concrete manifest digest. It SHALL resolve `latest` and the `stable` channel to the highest published stable version permitted by the current visibility rules at query time, and SHALL return that concrete digest to the client. It SHALL resolve the `beta` channel to the highest published visible version, including prereleases; stable releases SHALL also be eligible on the `beta` channel.

#### Scenario: Exact version resolves

- **WHEN** a client requests `infra@1.2.0`
- **THEN** the response identifies the digest recorded for `1.2.0`

#### Scenario: Latest resolves to concrete digest

- **WHEN** a client requests `latest` and a newer version is published afterwards
- **THEN** the client still installs the digest it received from the earlier resolution

#### Scenario: Stable skips prereleases

- **WHEN** the only versions newer than `1.2.0` are prereleases
- **THEN** `latest` and `stable` still resolve to `1.2.0`

#### Scenario: Beta includes prereleases

- **WHEN** `1.2.0` is stable and `2.0.0-beta.1` is published
- **THEN** the `beta` channel resolves to `2.0.0-beta.1`

### Requirement: Missing package and version
A request for an unknown package or version SHALL return a not-found result that names the requested reference and does not create an empty record.

#### Scenario: Unknown package
- **WHEN** a client requests `missing-package`
- **THEN** the registry reports not found and the catalogue is unchanged

#### Scenario: Unknown version of known package
- **WHEN** a client requests `infra@9.9.9`
- **THEN** the registry reports not found specifically for that version

### Requirement: HTTP catalogue listing

The registry SHALL expose `GET /v1/packages` with an optional `q` query parameter. The response SHALL be JSON containing a `packages` array of `{name, description, latestVersion, latestBeta}` objects, ordered by name. `latestVersion` SHALL be the highest stable visible version and `latestBeta` the highest visible version including prereleases; either SHALL be `null` when no matching version exists. An empty result SHALL return an empty array.

#### Scenario: List all packages

- **WHEN** a client requests `GET /v1/packages`
- **THEN** the response is `200` with every published package and its latest stable and beta versions

#### Scenario: Search by substring

- **WHEN** a client requests `GET /v1/packages?q=inf`
- **THEN** only packages whose names contain `inf` are returned

#### Scenario: Empty catalogue

- **WHEN** no packages are published
- **THEN** the response is `200` with an empty `packages` array

### Requirement: HTTP package details
The registry SHALL expose `GET /v1/packages/{name}` returning all versions and `GET /v1/packages/{name}/{version}` returning one version with its digest, revision, publication time and signature presence. An unknown package or version SHALL return `404` with a JSON error object.

#### Scenario: Package versions
- **WHEN** a client requests a published package by name
- **THEN** the response lists every version with its digest and publication time

#### Scenario: Exact version
- **WHEN** a client requests a published `name/version`
- **THEN** the response contains that version's digest and signature state

#### Scenario: Unknown package
- **WHEN** a client requests a package that does not exist
- **THEN** the response is `404` with an error code `not_found`

### Requirement: Archive download endpoint
The registry SHALL expose `GET /v1/packages/{name}/{version}/download` returning the stored `tar.gz` with `Content-Type: application/gzip` and an `X-Decli-Digest` header containing the manifest digest. An unknown package or version SHALL return `404` with a JSON error.

#### Scenario: Download a published version
- **WHEN** a client requests the download endpoint for a published version
- **THEN** it receives the archive bytes and the recorded digest header

#### Scenario: Unknown version
- **WHEN** a client requests the download endpoint for a missing version
- **THEN** the response is `404` and no bytes are returned

#### Scenario: Digest header matches metadata
- **WHEN** a client compares the header with the version metadata
- **THEN** both digests are equal
