# web/package-admin Specification

## Purpose

Defines administrative actions on published packages in the server interface while preserving the immutability of released versions.

## Requirements

### Requirement: Version overview
The administration view SHALL list every version of a package with its publication state and SHALL distinguish versions that are visible in the catalogue from those that are hidden.

#### Scenario: All versions listed
- **WHEN** an administrator opens a package's administration view
- **THEN** every version is shown with its state

#### Scenario: Hidden version marked
- **WHEN** a version is hidden from new installations
- **THEN** the view marks it as hidden

### Requirement: Visibility control
An administrator SHALL be able to change a package's visibility between public and internal. Visibility SHALL apply to discovery and installation but SHALL NOT rewrite already published revisions.

#### Scenario: Public to internal
- **WHEN** an administrator marks a package internal
- **THEN** unauthenticated search no longer returns it, while already installed clients keep running

#### Scenario: Internal to public
- **WHEN** an administrator marks a package public
- **THEN** it appears in the public catalogue with its existing versions

### Requirement: Hiding a version
An administrator SHALL be able to hide a specific version from new resolutions without deleting it. Exact installations of a hidden version SHALL remain possible for audit and rollback, and already installed revisions SHALL continue to run.

#### Scenario: Hidden version excluded from latest
- **WHEN** a version is hidden
- **THEN** `latest` resolution skips it

#### Scenario: Exact install still works
- **WHEN** a client installs the exact hidden version by `name@version`
- **THEN** the installation succeeds

### Requirement: No deletion of released versions
The administration interface SHALL NOT delete or overwrite a published version. Attempts to remove one SHALL be refused and the version SHALL remain resolvable.

#### Scenario: Delete attempt refused
- **WHEN** an administrator requests deletion of a published version
- **THEN** the registry refuses and the version stays available

#### Scenario: Content stays verifiable
- **WHEN** a version is hidden
- **THEN** its manifest and digest remain available to clients that reference it exactly

### Requirement: Administrative authorization and audit
Changing visibility, hiding a version or attempting deletion SHALL require an authenticated administrator and SHALL produce an audit record with actor, action, package, version and time.

#### Scenario: Unauthorized change
- **WHEN** a non-administrator attempts to hide a version
- **THEN** the action is refused and no state changes

#### Scenario: Audit record
- **WHEN** an administrator hides a version
- **THEN** an audit record is written for that action

### Requirement: Audit log view

The administration interface SHALL let an administrator view audit records newest first, showing the actor when known, the action, the package, the version and the time, and SHALL support filtering by package. The view SHALL require the `admin` permission; anonymous requests SHALL be redirected to login and signed-in tokens without `admin` SHALL be refused.

#### Scenario: Administrative actions are visible

- **WHEN** an administrator hides a version and opens the audit log
- **THEN** the record lists the acting token, action, package, version and time

#### Scenario: Filter by package

- **WHEN** the administrator filters the audit log by a package name
- **THEN** only records for that package are shown

#### Scenario: Non-administrator refused

- **WHEN** a signed-in token without the `admin` permission opens the audit log
- **THEN** the request is refused with `403`

#### Scenario: Anonymous redirected

- **WHEN** an anonymous user opens the audit log
- **THEN** the response redirects to the login page
