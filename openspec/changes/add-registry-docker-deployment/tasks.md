# Tasks

## 1. Prerequisite and deployment files

- [ ] 1.1 Confirm `add-registry-service` is implemented: `apps/registry` exists, exposes `/healthz` and `/readyz`, and provides a migration command; if any is missing, stop and report the blocker.
- [ ] 1.2 Create `deploy/.env.example` with `POSTGRES_PASSWORD`, `DECLI_ADMIN_TOKEN`, `DECLI_VERSION`, `REGISTRY_BIND` and `REGISTRY_PORT` placeholders; verify no real secret is committed and every variable is documented.
- [ ] 1.3 Create `deploy/docker-compose.yml` with `db`, `migrate` and `registry`, named volumes, health checks and loopback port binding; verify `docker compose config` resolves and shows no published database port.

## 2. Registry image and migrations

- [ ] 2.1 Add a multi-stage Dockerfile for `apps/registry` that runs as a non-root user and excludes development dependencies; verify the image builds and the container starts the registry binary.
- [ ] 2.2 Add the `migrate` entrypoint using the same image; verify it applies migrations to an empty database and is a no-op on a second run.
- [ ] 2.3 Verify a failing migration exits non-zero and prevents the registry container from starting.

## 3. Startup, readiness and health

- [ ] 3.1 Wire `depends_on` so the registry starts only after PostgreSQL is healthy and migrations complete; verify a fresh `docker compose up -d` reaches ready without manual steps.
- [ ] 3.2 Verify `/healthz` answers without the database and `/readyz` reports `503` when PostgreSQL is stopped and `200` when it is healthy.
- [ ] 3.3 Verify Compose reports the registry healthy only after `/readyz` succeeds.

## 4. Persistence and reset

- [ ] 4.1 Publish a fixture package, run `docker compose down` and `up -d`, and verify the package is still listed and installable.
- [ ] 4.2 Run `docker compose down -v` and verify the catalogue is empty after the next start.
- [ ] 4.3 Verify both named volumes are created and attached to the expected container paths.

## 5. Configuration, secrets and exposure

- [ ] 5.1 Remove a required variable from `.env` and verify startup fails with an error naming it.
- [ ] 5.2 Inspect the built image and Compose configuration and verify no admin token or database password is present.
- [ ] 5.3 Verify the default stack publishes only the registry port on `127.0.0.1` and PostgreSQL has no host port.

## 6. Upgrade and rollback

- [ ] 6.1 Build or tag two versions, start `v1`, publish a fixture package, upgrade to `v2` and verify the data is still available.
- [ ] 6.2 Roll back to `v1` with a backward-compatible schema and verify the registry starts and the data remains.
- [ ] 6.3 Document the case where a migration is not backward compatible and requires backup/restore instead of rollback.

## 7. Smoke and CI

- [ ] 7.1 Add `deploy/smoke.sh` that checks `/healthz`, `/readyz`, catalogue access and an authenticated publish/search round trip; verify it exits `0` on a ready stack and non-zero with the failed check named otherwise.
- [ ] 7.2 Add a CI job that builds the image, starts the stack with `.env.example` values, runs the smoke script, dumps logs on failure and always runs `down -v`; verify the job passes.
- [ ] 7.3 Verify the default network-free test suite still runs without Docker.

## 8. Documentation

- [ ] 8.1 Write `deploy/README.md` covering the one command, prerequisites, variables, ports, logs, reset, upgrade/rollback and troubleshooting; verify each documented command runs as written.
- [ ] 8.2 Link the deployment guide from the root `README.md` and add a short deployment note to `AGENTS.md`; verify both links resolve.
- [ ] 8.3 State in the guide that TLS, reverse proxy and web interfaces are not part of this stack and belong to the server-stack follow-up.
- [ ] 8.4 Add `add-registry-docker-deployment` and the one-command startup to the stage-02 section of `docs/roadmap.md`; verify the change table and stage-02 exit criteria mention the deployment.

## Workflow follow-up

- Apply this change only after `add-registry-service` has landed and its health and migration commands exist.
- Archive the change after the smoke and upgrade/rollback checks pass.
- Plan the server-stack follow-up (`Caddy`, TLS, Server Web UI) as a separate change.
