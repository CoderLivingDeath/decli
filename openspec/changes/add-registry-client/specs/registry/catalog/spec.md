# Spec Delta

## ADDED Requirements

### Requirement: Archive download endpoint
The registry SHALL expose `GET /v1/packages/{name}/{version}/download` returning the stored `tar.gz` with `Content-Type: application/gzip` and an `X-Decli-Digest` header containing the manifest digest. An unknown package or version SHALL return `404` with a JSON error.

#### Scenario: Download a published version
- **WHEN** a client requests the download endpoint for a published version
- **THEN** it receives the archive bytes and the recorded digest header

#### Scenario: Unknown version
- **WHEN** a client requests the download endpoint for a missing version
- **THEN** the response is `404` and no bytes are returned

#### Scenario: Digest header matches metadata
- **WHEN** a client compares the header with the version metadata
- **THEN** both digests are equal
