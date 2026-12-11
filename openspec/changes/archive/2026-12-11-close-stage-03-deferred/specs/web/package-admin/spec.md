## ADDED Requirements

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
