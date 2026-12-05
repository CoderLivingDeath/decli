# streaming/revisions Specification

## Purpose

Defines immutable, verifiable command revisions produced by streaming assembly, so execution always targets one complete and trusted revision.

## Requirements

### Requirement: Revision creation
Committing a command SHALL create a revision containing its specification, sealed scripts and metadata. The revision SHALL receive a content-addressed identifier and SHALL NOT change after creation.

#### Scenario: Commit creates revision
- **WHEN** a command is committed
- **THEN** a content-addressed revision identifier is recorded

#### Scenario: Mutation rejected
- **WHEN** an event attempts to modify a committed revision in place
- **THEN** the change is rejected and the existing revision is unchanged

### Requirement: Digest coverage
The revision digest SHALL be computed with SHA-256 over the command specification, every sealed script and the revision metadata, and SHALL be recorded as `sha256:<hex>`. Changing any covered byte SHALL produce a different digest.

#### Scenario: Script change changes digest
- **WHEN** the sealed script content differs
- **THEN** the computed revision digest differs

#### Scenario: Metadata change changes digest
- **WHEN** revision metadata covered by the digest changes
- **THEN** the computed digest differs

### Requirement: Verification before execution
Before executing a revision the runtime SHALL verify its digest and, when the signature policy requires it, its signature. A revision that fails either check SHALL NOT execute.

#### Scenario: Digest mismatch
- **WHEN** stored revision content does not match its digest
- **THEN** execution is refused and the previous trusted revision stays current

#### Scenario: Signature required
- **WHEN** the signature policy requires a trusted signature and the revision is unsigned
- **THEN** execution is refused with a policy error

### Requirement: Revision pinning
A running command SHALL remain bound to the revision selected at start. A newer revision committed during execution SHALL NOT affect the running process.

#### Scenario: Newer revision during run
- **WHEN** a new revision is committed while a command executes
- **THEN** the current run continues on its pinned revision

#### Scenario: Next run uses selected revision
- **WHEN** the user runs the command again after the new revision is committed
- **THEN** the new run resolves a revision according to the requested reference

### Requirement: Rejected revision leaves state intact
A rejection at any verification check SHALL leave the previously current revision and its registrations intact.

#### Scenario: Rejected revision
- **WHEN** a revision fails verification
- **THEN** the command remains available on its previous revision

#### Scenario: No partial registration
- **WHEN** a revision is rejected
- **THEN** none of its scripts or handlers become callable
