# Proposal

## Why

The one-command deployment change is blocked because there is no registry service to deploy. The platform specs define catalogue, publishing and token authentication, but no HTTP service, database schema, migration path or package verification exists. Stage 02 needs a working backend before the Compose stack, local client or web interfaces can be exercised.

## What Changes

- Add an `apps/registry` Bun service with HTTP endpoints for health, readiness, catalogue search, package details and publishing.
- Add a PostgreSQL schema and idempotent migrations for packages, versions and API tokens.
- Implement bearer-token authentication with a bootstrap administrator token, hash-only storage and publish permission checks.
- Implement package upload: accept a `tar.gz`, read `manifest.json`, verify file digests, manifest digest and Ed25519 signature, store the archive content-addressed and record metadata atomically.
- Add unit tests for manifest and token logic, and PostgreSQL integration tests for catalogue, publishing, duplicates and auth.
- Unblock `add-registry-docker-deployment`, which will containerize and smoke-test this service.
- **BREAKING**: none.

Out of scope: Server/Client Web UI, release channels, RBAC groups, audit screens, package client/install, workflow and streaming. Those stay in their own stages.

## Capabilities

### New Capabilities
- None.

### Modified Capabilities
- `registry/catalog`: adds the concrete HTTP catalogue and package-detail contract on top of the existing discovery requirements.
- `registry/publishing`: adds the HTTP publish endpoint and server-side archive, digest and signature verification.
- `registry/auth`: adds bearer-token request authentication and bootstrap administrator token behaviour.

## Impact

- New `apps/registry/` service, SQL migrations, Dockerfile-ready entrypoints and tests.
- New runtime dependencies: none beyond Bun built-ins (`Bun.serve`, `Bun.SQL`, `Bun.Archive`, WebCrypto).
- PostgreSQL is required for the service and its integration tests; unit tests remain database-free.
- No changes to the existing `src/` runtime, config schema or CLI grammar.
- After this change, `add-registry-docker-deployment` can build the image, run migrations and execute its smoke check.
