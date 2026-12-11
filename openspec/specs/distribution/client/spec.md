# distribution/client Specification

## Purpose

Defines the client-facing command surface that connects the `decli` CLI to a registry and to the local package store.

## Requirements

### Requirement: Platform command dispatch

The CLI SHALL recognize `pack`, `publish`, `login`, `logout`, `search`, `install`, `update`, `list`, `uninstall` and `run` as platform verbs. A first positional token SHALL be treated as a platform verb only when it exactly matches one of these and no file exists at that path; otherwise it SHALL be treated as a configuration path.

#### Scenario: Platform verb wins without a file

- **WHEN** the user runs `decli install infra@1.0.0` and no file named `install` exists
- **THEN** the install command runs

#### Scenario: Update is a platform verb

- **WHEN** the user runs `decli update infra` and no file named `update` exists
- **THEN** the update command runs

#### Scenario: Config named like a verb

- **WHEN** a file named `run` exists and the user runs `decli run greet`
- **THEN** `run` is treated as a configuration path, and the config form is used

#### Scenario: Existing grammar is unchanged

- **WHEN** the user runs `decli ./cli.json greet World`
- **THEN** the command executes exactly as before this change

### Requirement: Registry configuration
Platform commands SHALL resolve the registry from `--registry`, then `DECLI_REGISTRY`, then the default `http://127.0.0.1:8080`. A registry URL SHALL be normalized by removing a trailing slash.

#### Scenario: Explicit registry
- **WHEN** the user passes `--registry https://cli.example.com/`
- **THEN** requests use `https://cli.example.com` as the base URL

#### Scenario: Environment default
- **WHEN** `--registry` is absent and `DECLI_REGISTRY` is set
- **THEN** the environment value is used

### Requirement: Credential storage
`decli login <registry>` SHALL store the supplied token for that registry URL outside project directories, under `DECLI_HOME` (default `~/.decli`). `decli logout <registry>` SHALL remove it. A token passed with `--token` SHALL be used for the current command without being stored.

#### Scenario: Login persists
- **WHEN** the user logs in with `--token`
- **THEN** later publish commands for that registry use the stored token

#### Scenario: Logout removes
- **WHEN** the user logs out
- **THEN** publish without `--token` fails as unauthenticated

#### Scenario: Token is not written into the project
- **WHEN** the user logs in while inside a project directory
- **THEN** no credential file is created in that project

### Requirement: Search output
`decli search <query>` SHALL print matching package names, descriptions and latest versions. With `--json` it SHALL print the registry response as JSON. An empty result SHALL print an empty list and exit `0`.

#### Scenario: Human-readable search
- **WHEN** the user searches for `inf`
- **THEN** matching packages are printed in a readable list

#### Scenario: JSON search
- **WHEN** the user passes `--json`
- **THEN** the raw catalogue JSON is printed

### Requirement: Publish output
`decli publish <archive>` SHALL upload the archive with the resolved token and print the published name, version and digest. A duplicate version, invalid archive or authorization failure SHALL exit `1` with the registry error message.

#### Scenario: Successful publish
- **WHEN** a valid archive is published with a valid token
- **THEN** the command prints the version and digest and exits `0`

#### Scenario: Duplicate version
- **WHEN** the version already exists
- **THEN** the command exits `1` and reports the duplicate

### Requirement: Platform exit codes
Platform commands SHALL exit `0` on success, `1` on network, registry, verification or runtime failure, and `2` on invalid usage or a missing required argument.

#### Scenario: Missing argument
- **WHEN** the user runs `decli install` with no reference or archive
- **THEN** the command prints usage and exits `2`

#### Scenario: Registry unavailable
- **WHEN** the registry cannot be reached
- **THEN** the command exits `1` and reports the transport failure

### Requirement: Package update

`decli update <name>[@version] [--channel stable|beta]` SHALL update an installed package to the requested version or to the latest version of the selected channel. `--channel` SHALL default to `stable`. An exact `name@version` reference SHALL resolve that version and SHALL NOT be affected by channels.

#### Scenario: Update to the latest stable version

- **WHEN** `1.0.0` is installed and `1.1.0` is the latest stable version
- **THEN** `decli update demo` installs `1.1.0` and prints `1.0.0 -> 1.1.0` with the new digest

#### Scenario: Beta channel

- **WHEN** `1.1.0` is stable and `2.0.0-beta.1` is published
- **THEN** `decli update demo@beta` installs `2.0.0-beta.1`, while `decli update demo` installs `1.1.0`

#### Scenario: Exact reference ignores channels

- **WHEN** the user runs `decli update demo@1.1.0`
- **THEN** exactly `1.1.0` is installed regardless of the selected channel

### Requirement: Update output and idempotency

An update SHALL print the previous version, the new version and the new digest. When the installed version and digest already match the target, the command SHALL print that the package is up to date, exit `0` and write nothing. An update of a missing package, unknown version, older target, or an archive failing digest or signature verification SHALL exit `1` with an explicit error.

#### Scenario: Update is idempotent

- **WHEN** the target version and digest are already installed
- **THEN** the command prints that the package is up to date, exits `0` and writes nothing

#### Scenario: Unknown or not installed package

- **WHEN** the user updates a package that is not installed or does not exist in the registry
- **THEN** the command exits `1` and names the package

### Requirement: Update failure isolation

When an update fails, the previously installed version SHALL remain installed and runnable, and no metadata for the failed target SHALL be committed.

#### Scenario: Failed update keeps the working version

- **WHEN** the download digest does not match registry metadata during an update
- **THEN** the command exits `1`, the previous version stays installed, and `decli run demo <command>` still succeeds

### Requirement: Bulk update

`decli update --all` SHALL update every installed package name on the selected channel. It SHALL report each failed package, continue with the remaining packages, and exit `1` if any update failed.

#### Scenario: One package fails

- **WHEN** two packages are installed and one update cannot be verified
- **THEN** the other package is updated, the failure is reported, and the command exits `1`
