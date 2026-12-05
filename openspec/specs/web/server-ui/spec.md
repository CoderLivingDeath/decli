# web/server-ui Specification

## Purpose

Defines the server-side web interface for browsing the registry catalogue, inspecting published packages and preparing publications.

## Requirements

### Requirement: Catalogue browsing
The server interface SHALL list published packages with their names, descriptions and latest resolvable non-prerelease versions, and SHALL support search by name.

#### Scenario: Browse catalogue
- **WHEN** an anonymous user opens the catalogue
- **THEN** published packages are listed with their latest resolvable versions

#### Scenario: Search filters the list
- **WHEN** an anonymous user searches for a substring
- **THEN** only matching packages are shown

### Requirement: Package details
A package page SHALL show the package description, its versions, and for each version the revision, manifest digest, publication time and signature presence.

#### Scenario: Version details
- **WHEN** a user opens a package with three versions
- **THEN** all three versions and their digests are visible

#### Scenario: Signature state is explicit
- **WHEN** a version has no signature
- **THEN** the page states that it is unsigned

### Requirement: Publish view
An authenticated publisher SHALL be able to select a package archive and submit it for publication from the server interface. The view SHALL show validation and verification failures returned by the registry.

#### Scenario: Successful publish
- **WHEN** a publisher submits a valid archive
- **THEN** the new version appears in the package page

#### Scenario: Failed verification
- **WHEN** the registry rejects an archive because a digest or signature is invalid
- **THEN** the publish view shows the failing check and does not list the version

### Requirement: Read-only public access
Catalogue browsing and package details SHALL be available without authentication. Publication and administrative actions SHALL require an authenticated session.

#### Scenario: Anonymous cannot publish
- **WHEN** an anonymous user opens the publish view and submits
- **THEN** the action is refused with an authorization error

#### Scenario: Anonymous can inspect
- **WHEN** an anonymous user opens a package page
- **THEN** version metadata is visible without login
