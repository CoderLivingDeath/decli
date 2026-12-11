# Spec Delta

## ADDED Requirements

### Requirement: Transport bindings

The streaming runtime SHALL expose the same event stream over a stdio binding and an HTTP streaming binding. The stdio binding SHALL read events from standard input, write result events to standard output and diagnostics to standard error. The HTTP binding SHALL accept one producer stream per `POST /v1/streams` request with NDJSON content and SHALL answer on the response body.

#### Scenario: Same stream over both transports

- **WHEN** a fixture stream is delivered over stdio and again over HTTP
- **THEN** both sessions produce the same decoded events in the same order, the same committed commands and the same revisions

#### Scenario: Unsupported HTTP request

- **WHEN** a request uses another method, path, content type or stream mode than the contract allows
- **THEN** the server rejects it before reading the body with the matching status and a JSON error body

### Requirement: One-way stream mode

The HTTP binding SHALL support the one-way stream mode only, where the client finishes sending events and the server answers on the response body. A request for the duplex mode SHALL be rejected before the body is read with the `mode_unsupported` code, because the stage does not define client messages after the handshake.

#### Scenario: One-way is the default

- **WHEN** a request does not select a stream mode
- **THEN** the stream is handled in one-way mode

#### Scenario: Duplex rejected

- **WHEN** a request selects the duplex mode
- **THEN** it fails with `mode_unsupported` and no event from its body is applied

### Requirement: Handshake negotiation record

On accepting `stream.hello`, the consumer SHALL record the negotiated protocol version and capabilities and SHALL answer with a `stream.ready` result event at result sequence number `1`. The answer SHALL echo the accepted version and the capabilities the consumer will honour. Unknown capabilities SHALL be ignored and SHALL NOT admit event types.

#### Scenario: Accepted minor version

- **WHEN** the handshake announces `1.4` and a capability the consumer does not know
- **THEN** `stream.ready` reports `1.4`, the unknown capability is ignored and the stream continues

#### Scenario: Incompatible major version

- **WHEN** the handshake announces `2.0` to a consumer supporting `1.x`
- **THEN** the consumer emits `protocol_version_mismatch` and applies no assembly event

### Requirement: Assembly event catalogue

The stage SHALL accept the assembly event types `cli.create`, `command.create`, `script.create`, `script.append`, `script.seal`, `dependency.declare`, `command.bind` and `command.commit` with the payload fields this specification requires. The command specification in `command.create` SHALL reuse the `cli/config` command schema without handler or validator references. An event type outside the catalogue and the negotiated capabilities SHALL be rejected.

#### Scenario: Standard type accepted

- **WHEN** the producer emits `command.commit` for an existing command
- **THEN** the consumer applies it as a commit rather than an unknown type

#### Scenario: Missing required payload field

- **WHEN** `script.append` omits the script identifier
- **THEN** the event is rejected and both the stream and the affected command stay unchanged

### Requirement: Result event stream

The consumer SHALL report progress on a separate result stream whose sequence numbers start at `1` and increase by one. The result stream SHALL contain `stream.ready`, `command.committed`, `stream.warning`, `stream.error` and `stream.summary` events, and `stream.summary` SHALL be the last event of every session.

#### Scenario: Commit reported immediately

- **WHEN** a command commit is accepted
- **THEN** `command.committed` carrying the command identifier and revision is written before the next producer event is applied

#### Scenario: Summary after rejection

- **WHEN** the stream is rejected at any point
- **THEN** `stream.error` is followed by `stream.summary` and the session ends

### Requirement: Stable stream errors

Every fatal rejection SHALL be reported as one `stream.error` event with a stable code, a human-readable message and the identifier of the causing event when one exists. A repeated delivery of an already applied event SHALL be reported as `stream.warning` and SHALL NOT stop the stream. The set of codes and their causes SHALL be documented and SHALL NOT change meaning within a protocol major version.

#### Scenario: Error names the cause

- **WHEN** an append targets a sealed script
- **THEN** `stream.error` carries `script_sealed` and the identifier of the append event

#### Scenario: Warning does not stop the stream

- **WHEN** an identically replayed event is received
- **THEN** `stream.warning` reports `event_duplicate` and later events are still applied
