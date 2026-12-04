# Spec Delta

## Purpose

Defines the common event envelope and JSONL encoding used by streaming assembly and workflow execution, independent of transport and future codecs.

## ADDED Requirements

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
The same logical event stream SHALL produce the same decoded events and validation outcome regardless of codec or transport. Supported transports SHALL include stdio, HTTP streaming, SSE and WebSocket. Transport or codec metadata SHALL NOT change event semantics.

#### Scenario: Transport swap
- **WHEN** a stream is delivered over stdio and again over HTTP streaming
- **THEN** both consumers observe the same events in the same order

#### Scenario: SSE transport
- **WHEN** the same stream is delivered over SSE
- **THEN** the consumer observes the same events and validation outcome

#### Scenario: WebSocket transport
- **WHEN** the same stream is delivered over WebSocket
- **THEN** the consumer observes the same events and validation outcome

#### Scenario: Codec swap
- **WHEN** the same events are encoded as JSONL and as another supported codec
- **THEN** decoded event types, identifiers, sequences, revision references and payloads match
