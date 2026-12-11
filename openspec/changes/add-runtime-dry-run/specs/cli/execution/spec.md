# Spec Delta

## ADDED Requirements

### Requirement: Dry-run resolution

The described CLI SHALL accept the global `--dry-run` flag before or after the command name and before the `--` terminator. When active, the runtime SHALL print the resolved command name and every bound argument and option value, including values from env and defaults, and SHALL exit with code `0` without calling the handler.

#### Scenario: Values are shown

- **WHEN** the user runs `decli ./cli.json greet World --times 2 --dry-run`
- **THEN** stdout names the resolved command and shows `World`, the default `shout: false` and `times: 2`

#### Scenario: Handler is not called

- **WHEN** a command's handler writes files or prints output and the run uses `--dry-run`
- **THEN** the handler's effects do not happen

#### Scenario: Flag after the terminator

- **WHEN** `--dry-run` appears after `--`
- **THEN** it is a positional value, not the dry-run flag

### Requirement: Dry-run skips storage writes

A dry run SHALL NOT run storage preflight, `onLoad` or `onRun` creation, and SHALL NOT trigger storage cleanup for storages it did not create. Storage handles MAY remain available to validators.

#### Scenario: Missing storage file

- **WHEN** a storage declares `create: "onLoad"` and the run uses `--dry-run`
- **THEN** the storage file is not created

#### Scenario: Normal run still creates

- **WHEN** the same command runs without `--dry-run`
- **THEN** the storage is created as declared

### Requirement: Dry-run keeps validation and exit codes

A dry run SHALL run argument validators, then option validators, then the command validator as in a normal run. An invalid value or missing required value SHALL be a usage error with exit code `2` and SHALL print no resolution output. A successful dry run SHALL exit with `0`; handler failure codes cannot occur.

#### Scenario: Invalid value

- **WHEN** a validator rejects a value during a dry run
- **THEN** the run fails with code `2` and the message is printed to stderr
