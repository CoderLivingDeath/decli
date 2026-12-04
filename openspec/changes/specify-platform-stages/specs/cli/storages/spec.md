# Spec Delta

## Purpose

Defines how DeclI declares, resolves, creates and cleans up external storages, so handlers can rely on stable paths, lifecycle guarantees and explicit validation.

## ADDED Requirements

### Requirement: Storage kinds and base selection
A configuration SHALL be able to declare storages of type `config`, `env`, `log`, `temp` and `custom`. Each storage SHALL select a base — `app`, `cwd`, `config` or `temp` — and the resolved path SHALL stay inside that base.

#### Scenario: Each kind resolves
- **WHEN** a configuration declares all five storage types with valid paths
- **THEN** every handle exposes its type, kind and resolved absolute path

#### Scenario: Path escapes base
- **WHEN** a declared relative path resolves outside the selected base directory
- **THEN** preflight fails with a specification error and exit code `2`

### Requirement: Storage lifecycle triggers
`create` SHALL control when a storage is materialized: `never`, `onLoad`, `onRun` or `onAccess`. `onLoad` SHALL run before argument binding, `onRun` SHALL run after binding and before the handler, and `onAccess` SHALL create the storage on first use. `never` SHALL leave creation to the handler or an existing file.

#### Scenario: onRun creates before handler
- **WHEN** a storage declares `create: "onRun"` and its path does not exist
- **THEN** the storage exists by the time the handler starts

#### Scenario: never does not create
- **WHEN** a storage declares `create: "never"` and the path is absent
- **THEN** preflight does not create it and any handler access must handle absence

### Requirement: Cleanup ordering
Cleanup SHALL run according to `cleanup` (`never`, `always`, `onSuccess`, `onError`) after `onError` handling and SHALL NOT override the run's exit code. A failed cleanup SHALL be reported without changing the handler's result.

#### Scenario: Error cleanup keeps exit code
- **WHEN** the handler fails and a storage declares `cleanup: "onError"`
- **THEN** the storage is removed and the process still exits with the handler's failure code

#### Scenario: never preserves data
- **WHEN** a storage declares `cleanup: "never"`
- **THEN** its files remain after both successful and failed runs

### Requirement: Log storage semantics
A `log` storage SHALL append records rather than truncate the file, SHALL support `text` and `jsonl` formats, and SHALL respect its configured minimum level. When `sink` is enabled, runtime log messages SHALL also be written through the storage.

#### Scenario: Logs accumulate
- **WHEN** the same command runs twice with a `log` storage
- **THEN** the second run appends to the existing log file

#### Scenario: Level filters records
- **WHEN** a log storage is configured at `warn` level
- **THEN** `debug` and `info` messages are not written to it

### Requirement: Storage validation
`decli validate --storages` SHALL validate declared storages without creating missing files. Preflight failures for required files, format checks, required env keys and custom validators SHALL be specification errors (`2`); storage I/O failures inside a handler SHALL surface as runtime failures (`1`).

#### Scenario: Read-only validation
- **WHEN** validation runs against a missing declared file
- **THEN** the command reports the issue and does not create the file

#### Scenario: Handler I/O failure
- **WHEN** a handler reads a declared storage that disappeared after preflight
- **THEN** the run fails with a runtime error and exit code `1`
