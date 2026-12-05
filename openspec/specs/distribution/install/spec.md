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

### Requirement: Installed package layout
An installed package SHALL be extracted into a per-version directory under `DECLI_HOME`, and its `manifest.entry` SHALL identify the configuration file to run. Handler and validator references SHALL resolve relative to that configuration file.

#### Scenario: Extracted entry
- **WHEN** a package with `entry: "decli.json"` is installed
- **THEN** the installed directory contains `decli.json` and the referenced handlers

#### Scenario: Entry missing
- **WHEN** the manifest entry is absent after extraction
- **THEN** installation fails and no install record is written

### Requirement: Install from local archive or reference
`decli install <archive>` SHALL verify the manifest and file digests before installing. `decli install <name>@<version>` SHALL fetch metadata and the archive from the registry, verify the recorded digest and install it. `latest` SHALL resolve to the highest non-prerelease version returned by the registry.

#### Scenario: Local archive
- **WHEN** the user installs a valid local `tar.gz`
- **THEN** it is recorded in the local store with its manifest digest

#### Scenario: Registry reference
- **WHEN** the user installs `infra@1.0.0`
- **THEN** the client downloads the archive, verifies its digest and installs it

#### Scenario: Latest resolution
- **WHEN** the user installs `infra@latest`
- **THEN** the highest non-prerelease version is selected

### Requirement: Running an installed package
`decli run <name>[@<version>] <command> [args...]` SHALL resolve one installed version, verify that its blob still matches the recorded digest, and execute the command through the existing runtime with the installed configuration as the entry point. It SHALL NOT contact the registry.

#### Scenario: Run installed command
- **WHEN** the user runs a command from an installed package
- **THEN** the handler executes with the installed config and the user's cwd

#### Scenario: Offline run
- **WHEN** the registry is unreachable and the command performs only local work
- **THEN** the command still executes from the local store

#### Scenario: Corrupted install
- **WHEN** the stored blob no longer matches the recorded digest
- **THEN** the run is refused with an integrity error and exit code `1`

### Requirement: Installed package listing
`decli list` SHALL print each installed application with its version and manifest digest. `decli uninstall <name>[@<version>]` SHALL remove the install record and extracted directory while leaving content-addressed blobs that other installs may reference.

#### Scenario: List after install
- **WHEN** two versions of an application are installed
- **THEN** `decli list` shows both with their digests

#### Scenario: Uninstall one version
- **WHEN** one of two installed versions is uninstalled
- **THEN** the other version remains runnable
