# streaming/events Specification

## Purpose

Defines the common event envelope and JSONL encoding used by streaming assembly and workflow execution, independent of transport and future codecs.

## Requirements

### Requirement: Event envelope
Every event SHALL contain `seq`, `type` and `id`, and MAY contain `revision`, `replyTo` and a `payload`. `seq` SHALL be a positive integer that increases by one within a stream.

#### Scenario: Minimal event
- **WHEN** a producer emits a command creation event
- **THEN** the event carries a sequence number, a type in the `command.*` namespace and an identifier

#### Scenario: Revision reference
- **WHEN** an event refers to committed content
- **THEN** it carries the revision identifier in `revision`

### Requirement: Protocol handshake
Every stream SHALL begin with a `stream.hello` event carrying `streamId`, `protocolVersion` in SemVer and a list of supported capabilities. The first event SHALL have sequence number `1`. A consumer SHALL reject a stream whose major version differs from the supported major and SHALL reject assembly events that arrive before a valid handshake.

#### Scenario: Compatible major version
- **WHEN** a consumer supporting protocol `1.x` receives `stream.hello` with `1.4`
- **THEN** the stream is accepted and the announced capabilities are recorded

#### Scenario: Incompatible major version
- **WHEN** a consumer supporting `1.x` receives `2.0`
- **THEN** the stream is rejected before any assembly event is applied

#### Scenario: Missing handshake
- **WHEN** the first event is `cli.create` instead of `stream.hello`
- **THEN** the consumer rejects the stream

### Requirement: Compatible protocol evolution
Within one major version, a producer MAY add optional fields and announce new event types through the handshake capabilities, but SHALL NOT remove, rename or change the meaning of existing fields or event types. A consumer SHALL ignore unknown optional fields and unknown capabilities, and SHALL reject event types outside the negotiated set.

#### Scenario: Optional field ignored
- **WHEN** an event carries an envelope field the consumer does not know
- **THEN** the consumer processes the event using the known fields

#### Scenario: Announced capability used
- **WHEN** the handshake announces a capability and the producer emits its event type
- **THEN** the consumer routes the event to the matching handler

#### Scenario: Unannounced event type
- **WHEN** the producer emits a type that was neither standard nor announced
- **THEN** the consumer rejects the stream with an unknown-type error

### Requirement: Sequence validation
A consumer SHALL reject an event whose `seq` is not the next expected value, and SHALL report the stream identifier and the expected value. Events after the rejected one SHALL NOT be applied.

#### Scenario: Gap in stream
- **WHEN** the consumer expects sequence `5` and receives `7`
- **THEN** it rejects the stream with a gap error and does not apply event `7`

#### Scenario: Duplicate sequence
- **WHEN** the same sequence number arrives twice
- **THEN** the second event is rejected as out of order and is not applied twice

### Requirement: Event namespaces
Event types SHALL use the namespaces `cli.*`, `command.*`, `script.*`, `dependency.*`, `storage.*`, `workflow.*`, `step.*`, `execution.*` and `stream.*`. An event type that is neither standard nor negotiated in the handshake SHALL be rejected.

#### Scenario: Known namespace accepted
- **WHEN** an event declares `script.append`
- **THEN** the consumer routes it to the script handler

#### Scenario: Unknown type rejected
- **WHEN** an event declares a type outside the negotiated namespaces and capabilities
- **THEN** the stream is rejected with an unknown-type error

### Requirement: JSONL encoding
The JSONL codec SHALL encode one event per line as a UTF-8 JSON object. Blank lines SHALL be ignored; a malformed line SHALL fail the stream with its line number.

#### Scenario: Round trip
- **WHEN** an event is encoded to JSONL and decoded again
- **THEN** all envelope fields and the payload are preserved

#### Scenario: Malformed line
- **WHEN** a line is not valid JSON
- **THEN** decoding fails and reports the line number

### Requirement: Idempotent replay protection
A consumer SHALL use the combination of `streamId`, `seq` and event `id` to prevent applying the same event twice. Replayed events SHALL NOT change assembled state, and the consumer SHALL report the duplicate.

#### Scenario: Repeated delivery
- **WHEN** a producer delivers events that were already delivered earlier in the same stream
- **THEN** the consumer reports the duplicate and does not register duplicate commands or revisions

#### Scenario: Event id reused with new content
- **WHEN** two different events share an `id` in the same stream
- **THEN** the consumer rejects the second event as a conflict

### Requirement: Codec and transport neutrality
The same logical event stream SHALL produce the same decoded events and validation outcome regardless of codec or transport. Transport or codec metadata SHALL NOT change event semantics.

#### Scenario: Transport swap
- **WHEN** a stream is delivered over stdio and again over HTTP streaming
- **THEN** both consumers observe the same events in the same order

#### Scenario: Codec swap
- **WHEN** the same events are encoded as JSONL and as another supported codec
- **THEN** decoded event types, identifiers, sequences, revision references and payloads match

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

### Requirement: SSE response framing

The HTTP binding SHALL support an SSE response for the same one-way session. Each result event SHALL be written as one `event: decli` record with one JSON `data:` line and a terminating blank line. A record SHALL NOT carry `id:` or `retry:`.

#### Scenario: Same result stream over SSE

- **WHEN** the same fixture is sent as NDJSON accepted as `text/event-stream`
- **THEN** the SSE records carry the same result events in the same order as the NDJSON response

#### Scenario: Record framing

- **WHEN** a result event is written
- **THEN** it appears as one `event: decli` record with a single JSON `data:` line and no `id:` or `retry:`

### Requirement: SSE session lifecycle

A `POST /v1/streams` request with `accept: text/event-stream` SHALL receive the result stream as `text/event-stream`. `stream.ready` SHALL be the first record and `stream.summary` the last, then the response SHALL close. An unacceptable `accept` SHALL be rejected with `406` and an unsupported request body codec with `415`, before the body is applied.

#### Scenario: Summary closes the response

- **WHEN** `stream.summary` is written
- **THEN** the server closes the response and sends no later record

#### Scenario: Rejection preserved

- **WHEN** the producer stream is rejected
- **THEN** the SSE response carries `stream.error` followed by `stream.summary`

#### Scenario: Unsupported accept

- **WHEN** `accept` allows neither `text/event-stream` nor the NDJSON response
- **THEN** the request fails with `406` and no event is applied

### Requirement: WebSocket session binding

The HTTP server SHALL expose the one-way session at `GET /v1/streams/ws` under the subprotocol `decli.stream.v1`. One connection SHALL carry exactly one session. The client SHALL send one text frame per producer event and the server SHALL send one text frame per result event, closing with code `1000` after `stream.summary`. No reconnect or resume SHALL be provided.

#### Scenario: Same stream over WebSocket

- **WHEN** the fixture is sent as text frames over one WebSocket connection
- **THEN** the result frames carry the same events, committed commands and revisions as the stdio and HTTP sessions

#### Scenario: Wrong subprotocol

- **WHEN** the client requests no subprotocol or another subprotocol
- **THEN** the request fails with HTTP `400` and no session starts

#### Scenario: Session ends after summary

- **WHEN** the server writes `stream.summary`
- **THEN** it closes the connection with code `1000` and accepts no further frame

#### Scenario: No second session on one connection

- **WHEN** a client sends an event after the summary
- **THEN** the server applies nothing

### Requirement: WebSocket frame rejection

A binary frame SHALL produce `stream.error` with `codec_unsupported_construct` and `stream.summary`, then close with `1003`. A malformed or oversized frame SHALL produce the matching codec error and `stream.summary`, then close with `1002`. No event after the failure SHALL be applied.

#### Scenario: Binary frame

- **WHEN** the client sends a binary frame
- **THEN** the server reports `codec_unsupported_construct`, sends `stream.summary` and closes with `1003`

#### Scenario: Malformed frame

- **WHEN** a text frame fails to decode
- **THEN** the server sends the codec error and `stream.summary` and closes with `1002`
