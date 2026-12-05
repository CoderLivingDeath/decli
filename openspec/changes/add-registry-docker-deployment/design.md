# Design

## Context

See `proposal.md` — Why. Current constraints:

- There is no `deploy/` directory and no container image. The registry service itself is a stage-02 target and is not implemented yet.
- ADR-0009 fixes PostgreSQL as the registry database; ADR-0008 fixes API tokens behind a provider interface.
- The project's default test suite must stay network-free. A Compose stack is therefore a separate integration job, not part of `bun test tests`.
- The repository is still a single Bun package; the registry will live in `apps/registry` after the workspace migration.

## Goals / Non-Goals

**Goals:**

- A fresh checkout reaches a ready registry with one command: `docker compose up -d` from `deploy/`.
- Predictable startup ordering: database healthy → migrations complete → registry starts.
- Durable data across restarts and upgrades; an explicit destructive reset.
- Fail-fast configuration with no committed secrets and no public database port.
- A smoke check and CI job that exercise the same stack operators use.
- A documented upgrade and rollback path with pinned image tags.

**Non-Goals:**

- TLS, Caddy, Server Web UI or Client Web UI. These belong to the server-stack follow-up.
- Kubernetes, Swarm, HA, multi-node deployment or autoscaling.
- Automated backups, point-in-time recovery or secret managers.
- Sandboxing untrusted handlers (`add-execution-sandbox`).
- Changing registry API or storage behaviour; this change only deploys it.

## Decisions

### D1. Three-service Compose topology

The stack consists of `db` (PostgreSQL), `migrate` (one-shot) and `registry`. `registry` starts only after `db` is healthy and `migrate` completed successfully.

Alternatives: a single container with embedded PostgreSQL (rejected — contradicts ADR-0009 and couples data lifecycle to the app); `docker run` scripts (rejected — no dependency graph, no health checks); Kubernetes (rejected — far above the MVP).

### D2. Registry image built from `apps/registry`

The registry image is a multi-stage build from the future `apps/registry` workspace, runs as a non-root user and contains no secrets. Image tags are pinned through `DECLI_VERSION`; PostgreSQL uses an explicitly pinned tag in Compose, not `latest`.

Alternatives: prebuilt public image only (rejected — no reproducible source build); `latest` tags (rejected — rollback becomes impossible).

### D3. Loopback-only default exposure

Only the registry port is published, bound to `127.0.0.1` by default through `REGISTRY_BIND` and `REGISTRY_PORT` (default `8080`). PostgreSQL is reachable only on the internal Compose network.

Alternatives: publish PostgreSQL for convenience (rejected — unnecessary attack surface); bind all interfaces by default (rejected — no TLS yet).

### D4. Named volumes for state

`registry-db` stores PostgreSQL data and `registry-data` stores package content. Both survive `down` and image upgrades. `down -v` is documented as destructive and is the only reset path.

Alternatives: bind mounts (rejected — host path and permission drift); no volumes (rejected — data loss on every restart).

### D5. Environment configuration with fail-fast validation

`deploy/.env` supplies `POSTGRES_PASSWORD`, `DECLI_ADMIN_TOKEN`, `DECLI_VERSION`, `REGISTRY_BIND` and `REGISTRY_PORT`. `.env.example` contains placeholders only. The registry entrypoint validates required variables and exits with a message naming the first missing one.

Alternatives: defaults for secrets (rejected — insecure); Docker secrets (deferred — adds Swarm assumptions); config file baked into the image (rejected — secrets in layers).

### D6. One-shot migrations with a lock

The migration service uses the same image with a `migrate` command. It runs before the registry, is idempotent when no migrations are pending, and takes a database advisory lock so two `up` invocations cannot migrate concurrently. A non-zero migration exit prevents the registry from starting.

Alternatives: migrations inside the registry process (rejected — races and unclear failure); manual migration step (rejected — breaks one-command startup).

### D7. Health endpoints and Compose checks

`/healthz` is process liveness without database access. `/readyz` checks migration state and storage writability. Compose health checks call `/readyz`; the registry service has a start period long enough for migrations and first boot.

Alternatives: TCP-only checks (rejected — a listening process can still be unusable); database check inside `/healthz` (rejected — restart loops during database maintenance).

### D8. Smoke script as the acceptance gate

`deploy/smoke.sh` waits for readiness, checks the catalogue, publishes a uniquely named fixture package with the admin token, searches for it and cleans up where the API allows. It prints the failed check and exits non-zero on failure.

Alternatives: manual curl instructions (rejected — not repeatable); full e2e client install (deferred to the local-client change).

### D9. Pinned upgrade and compatible rollback

Upgrade changes `DECLI_VERSION`, runs `docker compose up -d`, and waits for migrations. Rollback changes the tag back and restarts. Rollback is guaranteed only for backward-compatible schemas; release notes must state when a backup/restore is required instead.

Alternatives: automatic downgrade migrations (rejected — unsafe and rarely correct); floating tags (rejected — no reproducibility).

### D10. Separate deployment CI job

CI builds the image, starts the stack with the example env, runs `smoke.sh`, collects logs on failure and always runs `down -v`. It is separate from the network-free unit suite.

Alternatives: run Compose in the default test job (rejected — slows local development and requires Docker); skip CI (rejected — deployment drift).

## Risks / Trade-offs

- **Registry does not exist yet** → this change is planned now but applied after `add-registry-service`; tasks state the prerequisite.
- **Migration race** → advisory lock plus one-shot service.
- **Windows volume permissions** → named volumes and a Windows CI leg; avoid host bind mounts.
- **Port conflicts** → configurable `REGISTRY_PORT`; document the default.
- **Secrets in `.env`** → `.env` is gitignored, `.env.example` has placeholders, images are checked for secrets.
- **No TLS** → loopback-only default; remote exposure requires the server-stack change with Caddy.
- **`down -v` data loss** → documented as destructive; no automatic cleanup.
- **Image size** → multi-stage build and production-only dependencies.

## Migration Plan

1. Implement `add-registry-service` first: HTTP API, PostgreSQL schema, migrations and health endpoints.
2. Add `deploy/` files, the registry Dockerfile and the migration entrypoint.
3. Verify fresh `up`, readiness, smoke, `down`/`up` persistence and `down -v` reset.
4. Verify upgrade and backward-compatible rollback with two image tags.
5. Add the CI job and operator README.
6. Rollback of this change: stop the stack, remove `deploy/`, keep or remove volumes explicitly. No application data is migrated by the deployment files themselves.

## Open Questions

None blocking. The PostgreSQL major version and backup automation are implementation choices for the registry service and a later operations change; they do not change these requirements.
