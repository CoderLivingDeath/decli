# Spec Delta

## ADDED Requirements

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
