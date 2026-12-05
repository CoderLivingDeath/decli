# platform/contracts Specification

## Purpose

Defines the durable behaviour every DeclI stage must preserve, so that registry, client, streaming runtime, workflow engine and web interfaces can be added without breaking the existing declarative runtime.

## Requirements

### Requirement: Local-first execution
Command handlers and workflow steps SHALL execute on the user's machine. The registry SHALL be used for discovery, distribution and optional remote generation, never as the default execution location for an installed application.

#### Scenario: Installed command runs locally
- **WHEN** a user runs an installed application command whose handler reads a local file
- **THEN** the handler executes in the local runtime process and the result reflects the local machine state

#### Scenario: Registry unavailable does not move execution
- **WHEN** the registry cannot be reached and the command's own logic does not call it
- **THEN** the command still executes locally and the registry is not contacted

### Requirement: Offline operation of installed applications
An installed application SHALL remain runnable without network access whenever its own logic does not require the network.

#### Scenario: Run during a network outage
- **WHEN** an application is already installed and the machine has no network connectivity
- **THEN** running a command that performs only local work succeeds from the local cache

#### Scenario: Network-dependent logic reports its own failure
- **WHEN** an installed command performs an HTTP request while offline
- **THEN** the failure surfaces as that command's runtime error rather than as a package-resolution error

### Requirement: One specification for all interfaces
A single normalized CLI specification SHALL drive the terminal help, generated web forms, programmatic SDK descriptors and AI tool adapters. Interfaces SHALL NOT maintain separate copies of commands, arguments or options.

#### Scenario: Command appears in every interface
- **WHEN** a command is declared once in the specification
- **THEN** terminal help, the generated web form and the SDK descriptor all expose the same arguments, options and descriptions

#### Scenario: Interface-specific documents are not required
- **WHEN** an application is prepared for a new interface
- **THEN** no additional command or option declarations are authored for that interface

### Requirement: Transport-independent event semantics
Event meaning SHALL be defined independently of serialization and transport. The same logical event stream encoded as JSONL, CBOR sequences or a YAML stream, and carried over stdio, HTTP streaming, SSE or WebSocket, SHALL decode to the same ordered events.

#### Scenario: Equivalent encodings decode identically
- **WHEN** the same event stream is encoded as JSONL and as CBOR sequences and then decoded
- **THEN** both decoders produce the same event types, identifiers, sequence numbers and payloads

#### Scenario: Codec does not change validation
- **WHEN** an event stream is delivered over a different transport using the same codec
- **THEN** sequence, revision and integrity checks produce the same outcome

### Requirement: Execution requires a complete verified revision
The runtime SHALL execute only complete, validated and authorized command or step revisions. Partially received scripts, unsealed fragments and revisions that fail integrity or authorization checks SHALL NOT be executed.

#### Scenario: Unsealed revision is rejected
- **WHEN** a command revision arrives with a script that has not been sealed
- **THEN** the runtime rejects the revision and no handler from it runs

#### Scenario: Integrity failure blocks execution
- **WHEN** a revision's content does not match its recorded integrity digest
- **THEN** the revision is rejected before any handler is invoked

### Requirement: Committed revisions are immutable
Once a revision is committed, its specification, scripts and metadata SHALL NOT change in place. Any modification SHALL produce a new revision with a new identifier.

#### Scenario: Installed revision is not mutated
- **WHEN** a user requests a change to an already installed command
- **THEN** a new revision is created and the previously installed revision remains unchanged

#### Scenario: Execution pins one revision
- **WHEN** a command runs while a newer revision is being published
- **THEN** the run uses exactly one revision for its whole lifetime

### Requirement: Existing CLI grammar stays valid
The platform SHALL preserve the current `decli <config> <command> [args...]` invocation, its global flag placement rules and its exit codes (`0` success, `1` runtime failure, `2` usage or specification error). Package, registry and UI commands SHALL coexist with this form.

#### Scenario: Existing configuration still runs
- **WHEN** a user runs a configuration that was valid before platform features were added
- **THEN** the command resolves and executes with unchanged output and exit code

#### Scenario: Runner flags keep their scope
- **WHEN** `--help` or `--version` appears before the configuration path
- **THEN** it is handled by the runner, and when it appears after the path it is handled by the described CLI
