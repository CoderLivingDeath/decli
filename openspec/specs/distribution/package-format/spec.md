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

### Requirement: Package build command
`decli pack --config <path> --out <archive>` SHALL build a signed package archive from a configuration. It SHALL write a normalized `decli.json`, the referenced handler and validator files, and a `manifest.json`, then print the archive path and digest.

#### Scenario: Build a package
- **WHEN** the user packs a valid JSON configuration with file-based handlers
- **THEN** the output archive contains `manifest.json`, `decli.json` and every referenced handler

#### Scenario: Missing output directory
- **WHEN** the output path's parent directory does not exist
- **THEN** the command creates it or fails with a clear usage error

### Requirement: Packaging inputs
`decli pack` SHALL accept JSON, TOML, YAML and TypeScript configurations whose handlers and validators are file references. A configuration containing inline functions SHALL be rejected because functions cannot be serialized into a package. Additional files SHALL be included with repeatable `--include <path>`.

#### Scenario: Inline function rejected
- **WHEN** a TypeScript configuration contains an inline handler function
- **THEN** packing fails with a specification error and no archive is written

#### Scenario: Include an extra file
- **WHEN** the user passes `--include ./assets/help.txt`
- **THEN** the file is present in the archive and in `files[]`

### Requirement: Package signing
`decli pack` SHALL sign the manifest digest with an Ed25519 private key supplied by `--key <file>` or `DECLI_SIGNING_KEY`. The key file SHALL be JSON `{keyId, privateKey}` where `privateKey` is base64 PKCS#8. The resulting `signatures[]` entry SHALL use `{keyId, algorithm: "ed25519", value}`.

#### Scenario: Signed package
- **WHEN** a key file is supplied
- **THEN** the manifest contains a signature that verifies against the matching public key

#### Scenario: Missing key
- **WHEN** neither `--key` nor `DECLI_SIGNING_KEY` is supplied
- **THEN** packing fails before writing the archive

### Requirement: Deterministic package timestamp
`decli pack` SHALL use `SOURCE_DATE_EPOCH` for `createdAt` and archive entry timestamps when it is set, and the current time otherwise. The manifest digest SHALL exclude `signatures` and `revision`.

#### Scenario: Reproducible timestamp
- **WHEN** two packs run with the same `SOURCE_DATE_EPOCH` and inputs
- **THEN** both archives have the same digest

#### Scenario: Wall-clock fallback
- **WHEN** `SOURCE_DATE_EPOCH` is not set
- **THEN** the archive is still valid but byte-identical rebuilds are not guaranteed
