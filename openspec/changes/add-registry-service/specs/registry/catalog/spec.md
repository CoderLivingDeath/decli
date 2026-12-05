# Spec Delta

## ADDED Requirements

### Requirement: HTTP catalogue listing
The registry SHALL expose `GET /v1/packages` with an optional `q` query parameter. The response SHALL be JSON containing a `packages` array of `{name, description, latestVersion}` objects, ordered by name. An empty result SHALL return an empty array.

#### Scenario: List all packages
- **WHEN** a client requests `GET /v1/packages`
- **THEN** the response is `200` with every published package and its latest version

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
