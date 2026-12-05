# Proposal

## Why

The registry is the first service that must run outside a developer machine, but today there is no deployment path at all: no `deploy/` directory, no container image, no database bootstrap, no health checks. Without a one-command deployment, every stage-02 test and demo would assemble PostgreSQL, migrations, secrets and ports by hand, and operators would have no repeatable way to start, upgrade or roll back the registry. This change defines and delivers a one-command Docker deployment for the registry backend.

## What Changes

- Add a `deployment/registry-stack` capability: one command (`docker compose up -d` from `deploy/`) starts PostgreSQL, runs migrations and starts the registry.
- Define readiness and liveness endpoints (`/healthz`, `/readyz`), Compose health checks and startup ordering.
- Define persistent volumes for database data and package content, plus the explicit destructive reset path.
- Define configuration through `.env` with fail-fast validation for required secrets and ports.
- Define migration execution as a one-shot job that blocks the registry until it succeeds.
- Define upgrade and rollback by pinned image tags while preserving data.
- Add a smoke check that proves the stack is usable after `up`, and a CI job that runs the same stack.
- Keep TLS, reverse proxy, Server Web UI and Client Web UI out of this change; they belong to the server-stack follow-up.

**BREAKING**: none. The registry service itself is not implemented yet; this change is sequenced after `add-registry-service`.

## Capabilities

### New Capabilities
- `deployment/registry-stack`: one-command startup, service readiness, persistence, migrations, configuration and secrets, upgrade/rollback and smoke verification for the registry backend running under Docker Compose.

### Modified Capabilities
- None. The registry's API and storage behaviour are already specified in `registry/catalog`, `registry/publishing` and `registry/auth`; this change only adds the deployment contract around them.

## Impact

- New `deploy/` directory: `docker-compose.yml`, `.env.example`, registry Dockerfile, migration entrypoint, smoke script and operator README.
- New CI job that builds the image and runs the Compose stack; existing network-free unit tests stay unchanged.
- No changes to `src/`, `tests/`, `spec/`, examples or the public CLI API.
- Prerequisites: `add-registry-service` (registry HTTP API, PostgreSQL schema and migrations) must exist before the Compose stack can be exercised. This change may be planned now and applied after that service lands.
- Operational impact: a documented host port (loopback by default), named volumes, required secrets and an explicit reset command.
