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

### Requirement: Deterministic item encoding

The CBOR encoder SHALL emit each event as exactly one definite-length data item and SHALL use the shortest form for integers and lengths. All map keys SHALL be UTF-8 text strings. Integers SHALL stay integers, and a non-integer number SHALL be encoded as a finite IEEE 754 binary64. The encoder SHALL NOT emit tags, indefinite-length items, byte strings, bignums or non-finite numbers.

#### Scenario: Stable encoding

- **WHEN** the same event is encoded twice
- **THEN** both encodings are byte-identical and contain one definite-length item

#### Scenario: Fractional payload value

- **WHEN** an event payload contains `3.5`
- **THEN** the item carries a finite binary64 and decodes back to `3.5`

#### Scenario: Non-finite number

- **WHEN** an event payload contains `NaN` or `Infinity`
- **THEN** encoding fails instead of emitting a CBOR value outside the accepted model

### Requirement: Accepted CBOR data model

The decoder SHALL accept only the JSON data model: `null`, booleans, integers in the safe range `-(2^53-1)..2^53-1`, finite numbers, UTF-8 strings, arrays and maps with text keys. It SHALL reject a tag, indefinite-length item, byte string, bignum, other simple value, non-finite number or non-string map key with `codec_unsupported_item`, and SHALL NOT construct a value for the rejected item.

#### Scenario: Tagged value

- **WHEN** a stream contains a tag such as `1(1700000000)`
- **THEN** decoding fails with `codec_unsupported_item` and no event is produced

#### Scenario: Byte string payload

- **WHEN** an event payload uses a CBOR byte string
- **THEN** decoding fails rather than converting it to text or an array

#### Scenario: Integer outside the safe range

- **WHEN** an item carries an integer that cannot round-trip through a JSON number
- **THEN** decoding fails with `codec_unsupported_item`

### Requirement: Incremental decode limits

The CBOR decoder SHALL read one item at a time from the byte stream and SHALL yield an event as soon as its item is complete. One item SHALL be capped at 1 MiB, and the decoder SHALL NOT buffer beyond the cap. A stream that ends inside an item SHALL fail as `codec_truncated_item`; a stream with zero bytes SHALL yield no events and SHALL leave handshake validation to the assembler.

#### Scenario: Item completed across chunks

- **WHEN** one item arrives split over several byte chunks
- **THEN** the decoder yields the event after the final chunk and before the next item starts

#### Scenario: Truncated item at EOF

- **WHEN** the input ends after a partial item
- **THEN** decoding fails with `codec_truncated_item` at the offset where decoding stopped

#### Scenario: Item over the cap

- **WHEN** one item exceeds 1 MiB
- **THEN** decoding fails with `codec_item_too_long` without buffering the whole item

#### Scenario: Empty input

- **WHEN** the codec receives zero bytes
- **THEN** it yields no events and the assembler reports the missing handshake

### Requirement: CBOR codec selection

A stream SHALL select CBOR explicitly through the `application/cbor-seq` content type and the `codec.cbor` handshake capability. A consumer SHALL NOT decode CBOR unless the capability was announced. JSONL SHALL remain the default when no codec is selected.

#### Scenario: Announced CBOR stream

- **WHEN** a request body uses `application/cbor-seq` and the handshake announces `codec.cbor`
- **THEN** the consumer decodes the body as a CBOR sequence

#### Scenario: Unannounced CBOR

- **WHEN** a CBOR body arrives without the `codec.cbor` capability
- **THEN** the consumer rejects the stream before applying any event

#### Scenario: No selection

- **WHEN** a stdio session selects no codec
- **THEN** it reads JSONL exactly as in stage 04
