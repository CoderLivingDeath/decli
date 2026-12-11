# Spec Delta

## ADDED Requirements

### Requirement: Transactional event application

The assembler SHALL validate and apply each event as one atomic transition. A rejected event SHALL leave the command registry, script contents, dependency edges and revisions exactly as they were before the event.

#### Scenario: Rejected event changes nothing

- **WHEN** a `script.append` is rejected
- **THEN** the script content and every registered command are unchanged

#### Scenario: No partial commit

- **WHEN** `command.bind` references one sealed and one unsealed script
- **THEN** no handler is registered and the command is not committed

### Requirement: Immediate availability of committed commands

A command SHALL enter the dynamic registry at the moment its `command.commit` event is accepted and SHALL be available to help and dispatch before any later event is consumed. A command with a new revision SHALL remain available on its previous revision while the new revision is assembled.

#### Scenario: Command usable mid-stream

- **WHEN** the first command of a stream commits while the second command is still receiving script events
- **THEN** the first command can be invoked before the second command commits

#### Scenario: Previous revision stays during recommit

- **WHEN** a commit starts a new revision of an already registered command
- **THEN** the registered command stays callable until the new revision is committed

### Requirement: Sealed script materialization

The assembler SHALL retain script chunks in arrival order and SHALL freeze the concatenated bytes at seal. Only sealed scripts of a committed command SHALL be materialized for execution. Appending to a sealed script, sealing twice or binding an unsealed script SHALL be rejected.

#### Scenario: No execution before commit

- **WHEN** a command has sealed scripts and a bind but no commit
- **THEN** no handler is importable and the command cannot execute

#### Scenario: Append after seal rejected

- **WHEN** a `script.append` arrives after `script.seal`
- **THEN** the assembler rejects it with `script_sealed` and the sealed bytes are unchanged

### Requirement: Dependency graph resolution

The assembler SHALL maintain a graph of declared dependencies between commands. A commit whose dependencies are not yet committed SHALL wait in a pending state and SHALL be registered when the last dependency commits. Self-dependencies, cycles and conflicting declarations SHALL be rejected, and a rejected dependency SHALL prevent every dependant from committing.

#### Scenario: Dependant waits

- **WHEN** a command commits before its declared dependency
- **THEN** it stays pending and is not visible in help until the dependency commits

#### Scenario: Dependant released

- **WHEN** the last missing dependency commits
- **THEN** the pending command is registered and `command.committed` is emitted for it

#### Scenario: Cycle rejected

- **WHEN** dependency declarations close a cycle
- **THEN** the stream fails with `dependency_cycle`

### Requirement: Pending commands at end of stream

At the end of a stream every command SHALL be either committed or listed as pending in `stream.summary`. A command still waiting for an unresolved dependency SHALL make the session fail with `dependency_unresolved` and SHALL NOT be registered.

#### Scenario: Unresolved dependency at EOF

- **WHEN** the stream ends while a command still waits for a dependency that never committed
- **THEN** the session reports `dependency_unresolved`, lists the command as pending and exits with code `2`

#### Scenario: Empty pending list

- **WHEN** every declared command committed before the stream ended
- **THEN** `stream.summary` lists no pending commands and the session exits with code `0`
