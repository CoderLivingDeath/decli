# Design

## Context

See `proposal.md` — Why. The baseline registry specs are now in `openspec/specs/registry/*`; this change adds the concrete HTTP and persistence contract needed to implement them. Constraints:

- Bun 1.4 provides `Bun.serve`, `Bun.SQL` for PostgreSQL and `Bun.Archive` for tar/tar.gz, so no HTTP framework or database driver is required.
- PostgreSQL is mandatory (ADR-0009); integration tests need a live database, unit tests must not.
- The deployment change needs `/healthz`, `/readyz`, a migration command and a publish/search path for its smoke check.
- The repository has no workspace yet; `apps/registry` can be a standalone Bun application without moving `src/`.

## Goals / Non-Goals

**Goals:**

- A runnable registry service with catalogue, publish, auth, health and migrations.
- Content-addressed archive storage and atomic metadata commits.
- Server-side manifest, digest and Ed25519 verification.
- Unit tests without a database and integration tests against PostgreSQL.
- An image-friendly entrypoint and a separate `migrate` command for Compose.

**Non-Goals:**

- Client install/run, web UIs, channels, RBAC groups, audit screens.
- Release channels, package yanking, multi-tenant ownership.
- Streaming or workflow endpoints.
- TLS and reverse proxy; those belong to the server-stack change.

## Decisions

### D1. Bun built-ins instead of a framework and driver

The service uses `Bun.serve` for HTTP, `Bun.SQL` for PostgreSQL and `Bun.Archive` for tar/tar.gz. Routing is a small explicit matcher over method and pathname.

Alternatives: Hono + `pg` (rejected — two dependencies for a small API); Node `http` (rejected — loses Bun's runtime advantages). Consequence: route matching, JSON errors and body limits are implemented and tested locally.

### D2. Standalone `apps/registry` package

`apps/registry` gets its own `package.json` and scripts (`start`, `migrate`, `test`) and does not require the root workspace split yet. The Dockerfile will build from the repository root and run this entrypoint.

Alternatives: wait for the workspace migration (rejected — blocks deployment); put the service in `src/` (rejected — mixes CLI runtime and server).

### D3. PostgreSQL schema

Tables:

- `packages(name primary key, description, created_at, updated_at)`
- `versions(package_name references packages, version, digest, revision, manifest jsonb, archive_path, signature jsonb, published_at, primary key(package_name, version))`
- `tokens(id, name, token_hash unique, permissions text[], created_at, revoked_at)`
- `schema_migrations(version primary key, applied_at)`

A unique constraint on `(package_name, version)` enforces immutability under concurrency.

### D4. Token authentication

Tokens are random opaque strings. The database stores only `sha256(token)` hex. Publish requires a token with the `publish` permission. `DECLI_ADMIN_TOKEN` is hashed at startup and upserted as the bootstrap administrator token; the raw value is never stored or logged.

Alternatives: store plaintext tokens (rejected); bcrypt/argon2 (rejected for MVP — tokens are high-entropy random values, SHA-256 is sufficient for lookup).

### D5. Package verification and signature format

The archive must contain `manifest.json` at its root. Verification order:

1. Parse the archive and reject path traversal or a missing root manifest.
2. Validate required manifest fields (`manifestVersion`, `name`, `version`, `revision`, `specVersion`, `decliEngine`, `entry`, `files`, `signatures`, `createdAt`).
3. Verify every `files[]` entry exists and matches its `sha256`.
4. Compute the manifest digest over canonical JSON with `signatures` and `revision` omitted; this digest is the package identity.
5. Verify at least one signature whose `algorithm` is `ed25519` and whose `keyId` exists in `DECLI_TRUSTED_KEYS` (JSON object of `keyId` → base64 raw 32-byte public key). The signed payload is the digest string.
6. Reject unsigned or unverifiable packages with `422`.

Signatures use `{keyId, algorithm: "ed25519", value: base64}`. `revision` is set to the computed digest, so identity is content-derived.

Alternatives: sign the whole manifest including signatures (rejected — circular); skip signatures for MVP (rejected — contradicts the publishing spec).

### D6. Content-addressed storage and atomic publish

Archive bytes are written to `DECLI_DATA_DIR/blobs/<digest>.tar.gz` via a temporary file and rename. Metadata is inserted in one transaction after the blob is durable. A failed insert leaves an unreferenced blob, which a later cleanup may remove; no version becomes visible.

Alternatives: store archives in PostgreSQL (rejected — large blobs and backup cost); write metadata first (rejected — visible version without content).

### D7. Migrations

`migrations/*.sql` are applied in filename order inside a transaction, guarded by a PostgreSQL advisory lock. Applied versions are recorded in `schema_migrations`. `bun run migrate` is a separate entrypoint used by the Compose one-shot service; the server never migrates on startup.

Alternatives: migrate on server boot (rejected — races and unclear failure); ORM migrations (rejected — no ORM).

### D8. HTTP contract

- `GET /healthz` → `200 {"status":"ok"}` without database access.
- `GET /readyz` → `200` when `SELECT 1` succeeds, migrations are current and the data directory is writable; otherwise `503`.
- `GET /v1/packages?q=` → `200 {"packages":[...]}`.
- `GET /v1/packages/{name}` → `200 {"name","versions":[...]}`.
- `GET /v1/packages/{name}/{version}` → `200` with digest, revision, publishedAt and `signed`.
- `POST /v1/packages` → `201` or `400/401/403/409/422` with `{"error":{"code","message"}}`.
- Request body limit defaults to 64 MiB and is configurable through `DECLI_MAX_PACKAGE_BYTES`.

### D9. Health and readiness

`/healthz` is process-only. `/readyz` checks the database, the migration table and a write probe in the data directory. Errors return `503` with a short reason but no secrets. Compose health checks use `/readyz`.

### D10. Test strategy

- Unit tests: canonical manifest digest, signature verification with fixed Ed25519 keys, token hashing, route matching and error mapping — no database.
- Integration tests: run against `DATABASE_URL` with a disposable database; cover publish, duplicate, search, details, auth failures and readiness. They are skipped when `DATABASE_URL` is absent.
- Remote verification: PostgreSQL and the service run on `myContabo-1` through Docker for the final integration pass.
- The default `bun test tests` suite stays network-free.

## Risks / Trade-offs

- **Ed25519 support differences** → use WebCrypto and verify with a fixed key pair in unit tests.
- **Large archives in memory** → `Bun.Archive.files()` loads contents; enforce a body limit and document the MVP ceiling.
- **Canonical JSON drift** → one stable serializer used by both digest and signature verification, covered by fixtures.
- **Signature key distribution** → `DECLI_TRUSTED_KEYS` is an MVP mechanism; key rotation and revocation remain roadmap work.
- **No Hono** → manual routing must handle trailing slashes, URL decoding and unknown routes explicitly.
- **PostgreSQL required** → integration tests are separated from the default suite; CI and Compose provide the database.
- **No TLS** → the service binds loopback in Compose; remote exposure needs the server-stack change.

## Migration Plan

1. Implement the service and migrations in `apps/registry`.
2. Run unit tests locally and integration tests against PostgreSQL on `myContabo-1`.
3. Build the image and hand it to `add-registry-docker-deployment` for Compose, smoke, persistence and upgrade checks.
4. Rollback: remove `apps/registry` and its migrations; no existing runtime data is touched.

## Open Questions

None blocking. Token scopes beyond `publish`, key rotation and archive streaming are deferred to later registry changes.
