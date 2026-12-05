# distribution/package-format Specification

## Purpose

Defines the portable package artifact and manifest that DeclI distributes, so publishers, registries and clients agree on identity, integrity and version references.

## Requirements

### Requirement: Archive layout
A package SHALL be a deterministic `tar.gz` archive with `manifest.json` at the archive root, the normalized CLI specification, handler sources or compiled JavaScript, and declared assets. No entry may resolve outside the archive root.

#### Scenario: Archive root contains manifest
- **WHEN** a client opens a package archive
- **THEN** `manifest.json` is found at the root and every declared file is present

#### Scenario: Path traversal is rejected
- **WHEN** an archive contains an entry whose path escapes the extraction root
- **THEN** the installer rejects the package before writing any file

### Requirement: Manifest fields
The manifest SHALL declare `manifestVersion`, `name`, `version`, `revision`, `specVersion`, `decliEngine`, `entry`, `files[]` and `signatures[]`, plus `createdAt`. Each `files[]` entry SHALL include its path, size and SHA-256 digest.

#### Scenario: Missing required field
- **WHEN** a manifest omits `entry` or `files[]`
- **THEN** validation fails and the package is not installable

#### Scenario: File list matches archive
- **WHEN** an archive contains a file absent from `files[]` or misses a declared file
- **THEN** the package is rejected as inconsistent

### Requirement: Content addressing
A package manifest SHALL be addressed as `sha256:<hex>` computed over its bytes, and a file's digest SHALL be computed over its bytes. Any content change SHALL produce a different digest and a different revision.

#### Scenario: Tampering changes digest
- **WHEN** one byte of a declared file is modified after packaging
- **THEN** its digest no longer matches the manifest and verification fails

#### Scenario: Identical content shares digest
- **WHEN** two archives have byte-identical manifests and files
- **THEN** both resolve to the same manifest digest

### Requirement: Version references
A package reference SHALL use `name@version` with a SemVer version and SHALL resolve to a manifest digest. Resolution of `latest` SHALL be an input to selection only; the installed or executed unit SHALL remain a concrete revision.

#### Scenario: Reference resolves to digest
- **WHEN** a client resolves `infra@1.2.0`
- **THEN** it receives the manifest digest for that exact version

#### Scenario: Invalid version is rejected
- **WHEN** a reference uses a version that is not valid SemVer
- **THEN** the client rejects it as a usage error with exit code `2` before any download or install

### Requirement: Reproducible packaging
Packaging SHALL normalize entry order, path separators, entry timestamps (mtime) and permissions. When `createdAt` is supplied from a deterministic source (for example `SOURCE_DATE_EPOCH`), the same inputs SHALL produce the same archive bytes on Windows, macOS and Linux.

#### Scenario: Rebuild is byte-identical
- **WHEN** the same configuration and handlers are packaged twice with the same deterministic timestamp source
- **THEN** both archives have the same digest

#### Scenario: Wall-clock timestamp
- **WHEN** `createdAt` is taken from the wall clock
- **THEN** the archive is still valid and verifiable, but byte-identical rebuilds are not guaranteed

#### Scenario: Platform differences do not leak
- **WHEN** a package is built on Windows and on Linux from identical inputs and the same deterministic timestamp source
- **THEN** entry paths use forward slashes and the normalized metadata matches
