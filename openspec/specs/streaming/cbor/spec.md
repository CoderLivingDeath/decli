# streaming/cbor Specification

## Purpose

Defines the CBOR sequences codec for DeclI event streams, preserving the same envelope, ordering and validation rules as JSONL.

## Requirements

### Requirement: CBOR sequence framing
The CBOR codec SHALL encode each event as one CBOR data item and SHALL concatenate items into a sequence without an outer array or length prefix. A decoder SHALL be able to read items incrementally.

#### Scenario: Multiple events in one payload
- **WHEN** three events are encoded into one buffer
- **THEN** the decoder reads three consecutive items without needing the total length

#### Scenario: Empty payload
- **WHEN** the payload contains no CBOR item
- **THEN** decoding yields no events, and stream validation reports the missing handshake

### Requirement: Envelope equivalence
Decoding a CBOR stream SHALL produce the same event types, identifiers, sequence numbers, revision references and payloads as decoding the equivalent JSONL stream.

#### Scenario: Same logical stream
- **WHEN** one stream is encoded as JSONL and CBOR
- **THEN** both decoders produce equal event objects

#### Scenario: Nested payload values
- **WHEN** an event payload contains nested arrays and maps
- **THEN** CBOR decoding preserves their structure and value types

### Requirement: Validation parity
Sequence checks, unknown-type rejection, replay protection and revision integrity checks SHALL behave identically for CBOR and JSONL streams.

#### Scenario: Sequence gap in CBOR
- **WHEN** a CBOR stream skips a sequence number
- **THEN** the consumer rejects it exactly as it would reject JSONL

#### Scenario: Duplicate event id
- **WHEN** a CBOR stream repeats an event identifier
- **THEN** the duplicate is reported and not applied twice

### Requirement: Decode errors identify position
A malformed CBOR item SHALL fail decoding with the byte offset or item index where decoding stopped, and SHALL NOT apply later items.

#### Scenario: Truncated item
- **WHEN** the stream ends in the middle of a CBOR item
- **THEN** decoding fails and reports the truncated position

#### Scenario: Unsupported item type
- **WHEN** an item uses a type the decoder does not accept
- **THEN** decoding fails and reports the item index
