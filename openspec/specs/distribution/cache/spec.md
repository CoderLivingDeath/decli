# distribution/cache Specification

## Purpose

Defines the local client store that keeps installed application metadata and package content consistent across installs, uninstalls, crashes and concurrent runs.

## Requirements

### Requirement: Metadata and content separation
Installed package metadata SHALL be stored in a local client SQLite database, and package content SHALL be stored as content-addressed blobs. Metadata SHALL reference blobs by digest rather than by mutable path.

#### Scenario: Two revisions share a blob
- **WHEN** two installed revisions contain an identical file
- **THEN** the store keeps one blob and both revisions reference its digest

#### Scenario: Metadata survives restart
- **WHEN** the client process exits and starts again
- **THEN** installed applications and their revisions are still listed

### Requirement: Transactional installation
Content SHALL be written before metadata is committed. If the process fails mid-install, the application SHALL NOT appear as installed, and unreferenced blobs MAY remain for later garbage collection.

#### Scenario: Crash before commit
- **WHEN** the client stops after writing blobs but before committing metadata
- **THEN** the application is not listed and the next install attempt can start cleanly

#### Scenario: Repeated install is idempotent
- **WHEN** the same revision is installed twice
- **THEN** the metadata remains valid and no duplicate application entry appears

### Requirement: Garbage collection
Garbage collection SHALL delete only blobs with no metadata reference. It SHALL NOT delete content belonging to an installed or currently running revision.

#### Scenario: Unreferenced blob is collected
- **WHEN** the last revision referencing a blob is uninstalled and garbage collection runs
- **THEN** the blob is removed

#### Scenario: Running revision is protected
- **WHEN** garbage collection runs while a revision is executing
- **THEN** blobs needed by that revision are retained

### Requirement: Integrity on access
Before executing content from the store, the client SHALL verify that blob digests still match metadata. A mismatch SHALL fail the run with exit code `1` and an integrity error instead of executing altered content.

#### Scenario: Blob modified on disk
- **WHEN** a stored blob no longer matches its recorded digest
- **THEN** the run is refused with exit code `1` and the integrity error identifies the affected content

#### Scenario: Missing blob
- **WHEN** metadata references a blob that is absent
- **THEN** the run fails with exit code `1` and reports the package as needing reinstall

### Requirement: Store location
The local store SHALL live under the application data directory selected by the client runtime and SHALL NOT be placed inside a project working directory by default.

#### Scenario: Project directory stays clean
- **WHEN** an application is installed from inside a project directory
- **THEN** no package metadata or blobs are written into that project
