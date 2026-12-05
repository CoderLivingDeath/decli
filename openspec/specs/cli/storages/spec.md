# cli/storages Specification

## Purpose

Defines how DeclI declares, resolves, creates and cleans up external storages, so handlers can rely on stable paths, lifecycle guarantees and explicit validation.

## Requirements

### Requirement: Storage kinds and base selection
A configuration SHALL be able to declare storages of type `config`, `env`, `log`, `temp` and `custom`. Each storage SHALL select a base — `app`, `cwd`, `config` or `temp` — with `temp` storages defaulting to `temp` and other kinds to `cwd`. A configured path SHALL be relative and SHALL resolve inside the selected base.

#### Scenario: Each kind resolves
- **WHEN** a configuration declares all five storage types with valid paths
- **THEN** every handle exposes its type, kind and resolved absolute path

#### Scenario: Path escapes base
- **WHEN** a declared relative path resolves outside the selected base directory
- **THEN** preflight fails with a specification error and exit code `2`

### Requirement: Storage lifecycle triggers
`create` SHALL control when a storage is materialized: `never`, `onLoad`, `onRun` or `onAccess`. `onLoad` SHALL run before argument binding, `onRun` SHALL run after binding and before the handler, and `onAccess` SHALL create the storage on first use. `never` SHALL not create the storage; a missing path fails when accessed through the handle.

#### Scenario: onRun creates before handler
- **WHEN** a storage declares `create: "onRun"` and its path does not exist
- **THEN** the storage exists by the time the handler starts

#### Scenario: never does not create
- **WHEN** a storage declares `create: "never"` and the path is absent
- **THEN** preflight does not create it and accessing it from a handler throws a storage error

### Requirement: Cleanup ordering
Cleanup SHALL run according to `cleanup` (`never`, `always`, `onSuccess`, `onError`) after `onError` handling, in reverse declaration order, and SHALL NOT override the run's exit code. Only storages the runtime created SHALL be removed. A failed cleanup SHALL be reported without changing the handler's result.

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
`bun packages/core/src/validate.ts --storages <config...>` SHALL validate declared storages read-only and SHALL NOT create missing files; any storage issue makes the command exit `1`. Runtime preflight failures for required storages — missing files, format checks, required env keys and custom validators — SHALL be specification errors (`2`); storage I/O failures through `ctx.storages` handles inside a handler SHALL surface as runtime failures (`1`).

#### Scenario: Read-only validation
- **WHEN** read-only validation runs against a missing storage that is required and not created by the runtime
- **THEN** the command reports the issue, exits `1` and does not create the file

#### Scenario: Handler I/O failure
- **WHEN** a handler reads a storage with `create: "never"` that disappeared after preflight
- **THEN** the run fails with a runtime error and exit code `1`

#### Scenario: Log sink write failure
- **WHEN** a log storage sink cannot be written during a run
- **THEN** the failure is reported as a warning and the run keeps its exit code
