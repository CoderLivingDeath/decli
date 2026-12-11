# Spec Delta

## MODIFIED Requirements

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
