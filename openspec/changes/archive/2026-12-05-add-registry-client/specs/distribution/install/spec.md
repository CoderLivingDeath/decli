# Spec Delta

## ADDED Requirements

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
