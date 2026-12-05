# Tasks

## 1. Service scaffold

- [x] 1.1 Create `apps/registry` with `package.json`, TypeScript config, `src/server.ts`, `src/config.ts` and `src/migrate.ts` entrypoints; verify `bun run apps/registry/src/server.ts` starts and `GET /healthz` returns `200`.
- [x] 1.2 Add environment parsing for `DATABASE_URL`, `DECLI_DATA_DIR`, `DECLI_ADMIN_TOKEN`, `DECLI_TRUSTED_KEYS`, `PORT` and `DECLI_MAX_PACKAGE_BYTES`; verify missing required values fail with a named error.

## 2. Database and migrations

- [x] 2.1 Add `apps/registry/migrations/001_init.sql` with `packages`, `versions`, `tokens` and `schema_migrations`; verify the schema applies to an empty PostgreSQL database.
- [x] 2.2 Implement `migrate` with filename ordering, a transaction per migration and an advisory lock; verify a second run is a no-op and a failing migration rolls back.

## 3. Authentication

- [x] 3.1 Implement `sha256` token hashing, bootstrap upsert of `DECLI_ADMIN_TOKEN` with `publish` permission and bearer extraction; verify the raw token is never stored or logged.
- [x] 3.2 Add authorization checks for publish requests and verify `401` for missing/unknown tokens and `403` for a token without `publish`.

## 4. Package verification

- [x] 4.1 Implement canonical manifest serialization excluding `signatures` and `revision`, manifest digest and revision derivation; verify fixtures produce stable digests.
- [x] 4.2 Implement archive parsing with `Bun.Archive`, root `manifest.json` lookup, path traversal rejection and per-file SHA-256 checks; verify malformed archives are rejected with `400` and digest mismatches with `422`.
- [x] 4.3 Implement Ed25519 verification against `DECLI_TRUSTED_KEYS` with the documented signature object; verify valid, invalid and unknown-key signatures.

## 5. Catalogue API

- [x] 5.1 Implement `GET /v1/packages` with optional `q`, name ordering and an empty array result; verify against seeded data.
- [x] 5.2 Implement `GET /v1/packages/{name}` and `/{name}/{version}` with digest, revision, publication time and signature state; verify unknown targets return `404` JSON.

## 6. Publishing API

- [x] 6.1 Implement `POST /v1/packages` with body limit, verification pipeline, content-addressed blob write and transactional metadata insert; verify `201` and atomic failure behaviour.
- [x] 6.2 Enforce `(package_name, version)` uniqueness and return `409` on duplicates; verify concurrent publication accepts exactly one request.

## 7. Readiness

- [x] 7.1 Implement `/readyz` checking database connectivity, migration state and data-directory writability; verify `503` when the database is stopped and `200` when healthy.
- [x] 7.2 Verify `/healthz` stays `200` while `/readyz` is failing.

## 8. Tests and documentation

- [x] 8.1 Add unit tests for config parsing, token hashing, canonical digest, signatures and route matching; verify they run without a database.
- [x] 8.2 Add PostgreSQL integration tests for publish, duplicate, search, details, auth and readiness; verify they are skipped without `DATABASE_URL`.
- [x] 8.3 Run the integration suite against PostgreSQL on `myContabo-1`; verify all registry scenarios pass remotely.
- [x] 8.4 Write `apps/registry/README.md` with local run, migrate, environment, API examples and key format; verify the documented commands run as written.

## Workflow follow-up

- After this change lands, resume `add-registry-docker-deployment` from task 1.1.
- Archive this change after the deployment smoke test passes against the built image.
