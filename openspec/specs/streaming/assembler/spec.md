# streaming/assembler Specification

## Purpose

Defines how a DeclI application is assembled incrementally from events, when its commands become available, and how incomplete definitions are prevented from executing.

## Requirements

### Requirement: Incremental lifecycle
After a valid `stream.hello` handshake, the assembler SHALL apply events according to the lifecycle `cli.create` → `command.create` → (`script.create` → zero or more `script.append` → `script.seal`) → `command.bind` → `command.commit`. Each non-create event SHALL apply to an existing entity; create events introduce one. An event for an unknown identifier SHALL be rejected.

#### Scenario: Command assembled incrementally
- **WHEN** a stream creates a command, appends a script, seals it, binds it and commits it
- **THEN** the command is registered after the commit event

#### Scenario: Assembly before handshake
- **WHEN** an assembly event arrives before `stream.hello` is accepted
- **THEN** the assembler rejects it and registers nothing

#### Scenario: Unknown target
- **WHEN** `script.append` references a script that was never created
- **THEN** the assembler rejects the event and does not change the registry

### Requirement: Commands become available only after commit
A command SHALL become callable only after `command.commit`. Before commit, help and dispatch SHALL NOT expose it.

#### Scenario: Available after commit
- **WHEN** the commit event for `status` is accepted
- **THEN** `status` appears in help and can be invoked

#### Scenario: Not available before commit
- **WHEN** a command has been created and bound but not committed
- **THEN** invoking it fails as unknown and it is absent from help

### Requirement: Sealing before binding
A script SHALL accept `script.append` only before `script.seal`. Binding an unsealed script SHALL be rejected, and appending to a sealed script SHALL be rejected.

#### Scenario: Append after seal
- **WHEN** a stream appends code to a sealed script
- **THEN** the assembler rejects the event

#### Scenario: Bind unsealed script
- **WHEN** a command binds a script that has not been sealed
- **THEN** the commit is rejected and no handler is registered

### Requirement: Dependency ordering
Commands that declare dependencies SHALL become available only after those dependencies are committed. A failed dependency SHALL prevent dependent commands from committing.

#### Scenario: Dependency satisfied later
- **WHEN** a command arrives before its declared dependency
- **THEN** it remains pending until the dependency commits

#### Scenario: Failed dependency
- **WHEN** a dependency is rejected
- **THEN** dependent commands are rejected and never become callable

### Requirement: Duplicate identifiers
Creating a command with an identifier that already exists in the same stream SHALL be rejected unless the event defines a new revision of that command.

#### Scenario: Duplicate command
- **WHEN** two `command.create` events use the same id without defining a new revision
- **THEN** the second is rejected

#### Scenario: New revision is allowed
- **WHEN** a committed command is redefined and committed again
- **THEN** the new revision is assembled while the previous one remains valid
