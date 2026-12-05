# distribution/install Specification

## Purpose

Defines how a user installs, lists, runs and removes DeclI applications from local archives or registry references while keeping installed revisions immutable and runnable offline.

## Requirements

### Requirement: Install sources
`decli install` SHALL accept a local package archive or a `name@version` registry reference. On success it SHALL report the installed name, version and manifest digest.

#### Scenario: Install from archive
- **WHEN** the user runs `decli install ./infra.tar.gz`
- **THEN** the application is recorded locally and the output names its digest

#### Scenario: Install from reference
- **WHEN** the user runs `decli install infra@1.2.0` with a configured registry
- **THEN** the client downloads, verifies and installs that version

### Requirement: Verification before install
The client SHALL verify the archive layout, every file digest, the manifest digest and the signature policy before committing an installation. A failed check SHALL leave no installed record.

#### Scenario: Digest mismatch
- **WHEN** a downloaded archive does not match its manifest digest
- **THEN** installation fails with exit code `1` and the previously installed version, if any, stays active

#### Scenario: Unsigned package under strict policy
- **WHEN** the client policy requires a trusted signature and the package has none
- **THEN** installation is refused with a policy error and exit code `1`

### Requirement: Listing and removal
`decli list` SHALL show installed applications with their versions and revisions. `decli uninstall <name>` SHALL remove the application record and its exclusive content while leaving shared content referenced by other revisions intact.

#### Scenario: List installed applications
- **WHEN** two applications are installed
- **THEN** `decli list` shows both with their installed versions

#### Scenario: Uninstall keeps shared content
- **WHEN** two revisions share a blob and one is uninstalled
- **THEN** the shared blob remains available to the other revision

### Requirement: Running installed commands
`decli run <name> <command> [args...]` SHALL execute an installed application locally using exactly one pinned revision for the process lifetime. It SHALL work without network access when the command's own logic does not require it.

#### Scenario: Offline run
- **WHEN** the registry is unreachable and the installed command only touches local files
- **THEN** the command completes successfully from the local cache

#### Scenario: Version is optional
- **WHEN** the user runs `decli run infra@latest status` and a newer version is being installed
- **THEN** the run uses one revision throughout and does not switch mid-execution

### Requirement: Install errors are explicit
An unknown package, unknown version, malformed archive or unsupported manifest version SHALL fail with exit code `1` and an error that identifies the failed check. No partial application SHALL appear in `decli list`.

#### Scenario: Unknown version
- **WHEN** the user installs `infra@9.9.9` and that version does not exist
- **THEN** the command exits with code `1` and the installed set is unchanged

#### Scenario: Unsupported manifest version
- **WHEN** a package declares a manifest version newer than the client supports
- **THEN** the client refuses installation with exit code `1` and names the unsupported version
