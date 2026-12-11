# Spec Delta

## ADDED Requirements

### Requirement: Canonical revision digest

The revision digest SHALL be computed over canonical JSON of the command specification, the sealed scripts and the revision metadata. Canonical JSON SHALL use UTF-8, no insignificant whitespace, object keys sorted by code point and arrays in declared order. Script content SHALL be covered by its SHA-256 hash and SHALL also be retained so verification re-hashes the bytes. The digest SHALL be recorded as `sha256:` followed by lowercase hexadecimal.

#### Scenario: Deterministic digest

- **WHEN** the same specification, scripts and metadata are assembled twice
- **THEN** both revisions receive the same `sha256:` identifier

#### Scenario: Metadata covered

- **WHEN** only the revision metadata differs
- **THEN** the computed digest differs

### Requirement: Revision identity and resolution

The digest SHALL be the revision identifier. A command MAY have several committed revisions, all of which SHALL remain available and immutable. A revision reference SHALL be either `latest` or an explicit `sha256:` identifier, and `latest` SHALL resolve to the most recently committed revision of that command.

#### Scenario: Latest resolves to newest

- **WHEN** a command with an earlier revision commits a new one
- **THEN** `latest` resolves to the new revision while the earlier one is still addressable

#### Scenario: Unknown revision reference

- **WHEN** a request names a digest that was never committed
- **THEN** execution is refused and no handler runs

### Requirement: Signature policy

The revision signature SHALL be a detached Ed25519 signature over the digest string, and the host SHALL select a policy of `ignore` or `require`. Under `require`, an unsigned revision, an unknown signing key or an invalid signature SHALL be rejected before registration or execution.

#### Scenario: Signature required and missing

- **WHEN** the policy is `require` and a commit carries no signature
- **THEN** the revision is rejected with `revision_signature_required`

#### Scenario: Signature ignored

- **WHEN** the policy is `ignore` and a commit carries no signature
- **THEN** the revision is accepted and the digest check still applies

### Requirement: Execution-time reverification

Before importing a handler the runtime SHALL re-verify the revision digest against its retained specification and scripts and, under the `require` policy, its signature. A revision that fails either check SHALL NOT execute and the previously current revision SHALL remain current.

#### Scenario: Retained content tampered

- **WHEN** retained script bytes no longer match the revision digest
- **THEN** execution is refused and no handler from that revision is invoked

#### Scenario: Pinned run unaffected

- **WHEN** a run has started on a revision and a newer revision is committed during execution
- **THEN** the run keeps its snapshot and the next invocation resolves the reference again
