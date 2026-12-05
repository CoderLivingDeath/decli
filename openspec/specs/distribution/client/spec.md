# distribution/client Specification

## Purpose

Defines the client-facing command surface that connects the `decli` CLI to a registry and to the local package store.

## Requirements

### Requirement: Platform command dispatch
The CLI SHALL recognize `pack`, `publish`, `login`, `logout`, `search`, `install`, `list`, `uninstall` and `run` as platform verbs. A first positional token SHALL be treated as a platform verb only when it exactly matches one of these and no file exists at that path; otherwise it SHALL be treated as a configuration path.

#### Scenario: Platform verb wins without a file
- **WHEN** the user runs `decli install infra@1.0.0` and no file named `install` exists
- **THEN** the install command runs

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
