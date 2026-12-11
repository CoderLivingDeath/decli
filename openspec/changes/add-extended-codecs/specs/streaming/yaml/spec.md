# Spec Delta

## ADDED Requirements

### Requirement: Safe YAML data model

The YAML decoder SHALL parse with the YAML 1.2 core schema and SHALL accept only JSON-compatible values: strings, booleans, null, finite numbers, arrays and mappings with string keys. It SHALL reject custom tags, anchors, aliases, merge keys and non-JSON constructs such as timestamps, binary, sets, ordered maps and complex keys without constructing application objects. Duplicate mapping keys SHALL be rejected.

#### Scenario: Alias rejected

- **WHEN** a document defines an anchor and reuses it through an alias
- **THEN** decoding fails with `codec_unsupported_construct` and constructs nothing

#### Scenario: Merge key rejected

- **WHEN** a mapping uses `<<` to merge another mapping
- **THEN** decoding fails instead of expanding the merge

#### Scenario: Timestamp stays a string only when quoted

- **WHEN** a value is written as a quoted `"2026-12-11"`
- **THEN** it decodes as a string, while an unquoted timestamp is rejected

#### Scenario: Array and null preserved

- **WHEN** a payload contains nested arrays, booleans and null
- **THEN** they decode to the same JSON-compatible values

### Requirement: Document framing bytes

The YAML encoder SHALL write `---` followed by one line break before every document and SHALL NOT write a document end marker. Each document SHALL be one mapping representing one event. The decoder SHALL accept both `---` and `...`, SHALL ignore empty documents, and SHALL require every non-empty document to be a mapping.

#### Scenario: Encoded separators

- **WHEN** three events are encoded
- **THEN** the output contains exactly three `---` separators and no `...`

#### Scenario: Document end marker accepted

- **WHEN** an input document ends with `...`
- **THEN** it decodes normally and the marker does not produce an event

#### Scenario: Empty document ignored

- **WHEN** an empty document sits between two events
- **THEN** it produces no event and does not shift sequence validation

#### Scenario: Non-mapping document

- **WHEN** a document contains a sequence or a scalar at the top level
- **THEN** decoding fails with `codec_malformed_document`

### Requirement: Document size limits

One YAML document SHALL be capped at 1 MiB. Exceeding the cap SHALL fail with `codec_document_too_long`. Parse and safety failures SHALL stop the stream at the failing document and SHALL apply no later document.

#### Scenario: Oversized document

- **WHEN** one document exceeds 1 MiB
- **THEN** decoding fails with `codec_document_too_long` and names its index

#### Scenario: Later documents skipped

- **WHEN** the third document is rejected
- **THEN** events from documents one and two are delivered and documents four and later are not applied

### Requirement: YAML codec selection

A stream SHALL select YAML explicitly through the `application/yaml` content type and the `codec.yaml` handshake capability. A consumer SHALL NOT decode YAML unless the capability was announced.

#### Scenario: Announced YAML stream

- **WHEN** a request body uses `application/yaml` and the handshake announces `codec.yaml`
- **THEN** the consumer decodes the body as a YAML document stream

#### Scenario: Unannounced YAML

- **WHEN** a YAML body arrives without the `codec.yaml` capability
- **THEN** the consumer rejects the stream before applying any event
