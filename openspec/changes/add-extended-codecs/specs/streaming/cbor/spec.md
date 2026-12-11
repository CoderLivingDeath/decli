# Spec Delta

## ADDED Requirements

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
