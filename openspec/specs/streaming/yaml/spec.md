# streaming/yaml Specification

## Purpose

Defines the YAML stream codec for human-readable DeclI event streams while keeping the same event envelope and rejecting unsafe YAML constructs.

## Requirements

### Requirement: Document stream framing
The YAML codec SHALL encode each event as one YAML document in a multi-document stream separated by `---`. Document order SHALL equal event sequence order.

#### Scenario: Three documents
- **WHEN** three events are encoded
- **THEN** the output contains three documents in sequence order

#### Scenario: Order preserved
- **WHEN** a stream is decoded
- **THEN** events are delivered in the same order as the documents

### Requirement: Safe parsing
The decoder SHALL reject custom tags, executable or object-constructing tags, and duplicate mapping keys. It SHALL NOT construct arbitrary application objects from YAML tags.

#### Scenario: Custom tag rejected
- **WHEN** a document uses an unknown `!tag`
- **THEN** decoding fails without constructing a value

#### Scenario: Duplicate key rejected
- **WHEN** one mapping repeats a key
- **THEN** decoding fails and reports the document index

### Requirement: Envelope equivalence
Decoding a YAML stream SHALL produce the same event types, identifiers, sequence numbers, revision references and payloads as the equivalent JSONL stream.

#### Scenario: Same logical stream
- **WHEN** one stream is encoded as JSONL and YAML
- **THEN** both decoders produce equal event objects

#### Scenario: Scalar types preserved
- **WHEN** a payload contains strings, numbers, booleans and null
- **THEN** YAML decoding preserves their JSON-compatible types

### Requirement: Document errors
A malformed document SHALL fail the stream with its document index and SHALL NOT apply documents after the failure.

#### Scenario: Invalid document
- **WHEN** a document is not a mapping or cannot be parsed
- **THEN** decoding fails and names the document index

#### Scenario: Empty document
- **WHEN** a stream contains an empty document between events
- **THEN** the empty document is ignored without shifting sequence validation
