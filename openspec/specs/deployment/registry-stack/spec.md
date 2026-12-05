# deployment/registry-stack Specification

## Purpose

Defines the one-command Docker Compose deployment of the registry backend: startup, readiness, migrations, persistence, configuration, upgrades and smoke verification.

## Requirements

### Requirement: One-command startup
From the `deploy/` directory, `docker compose up -d` SHALL start the database, apply pending migrations and start the registry without further manual steps. The command SHALL return success when Compose accepts the stack; readiness SHALL be reported separately through `/readyz`.

#### Scenario: Fresh stack starts
- **WHEN** `deploy/.env` contains the required values and no volumes exist
- **THEN** `docker compose up -d` starts all services and the registry becomes ready within the documented timeout

#### Scenario: Missing required configuration
- **WHEN** a required variable is absent from `.env`
- **THEN** startup fails before the registry starts and the error names the missing variable

### Requirement: Readiness and liveness
The registry SHALL expose `/healthz` for liveness and `/readyz` for readiness. `/healthz` SHALL answer without database access. `/readyz` SHALL report ready only when migrations are current and package storage is writable. Compose health checks SHALL use these endpoints.

#### Scenario: Database unavailable
- **WHEN** PostgreSQL is stopped while the registry process is running
- **THEN** `/healthz` still answers `200`, `/readyz` answers `503` and the registry container becomes unhealthy

#### Scenario: Stack is ready
- **WHEN** migrations are current and storage is writable
- **THEN** `/readyz` answers `200` and Compose reports the registry healthy

### Requirement: Migration job
Migrations SHALL run as a one-shot service before the registry starts. Re-running `docker compose up -d` SHALL be idempotent when no migrations are pending. A failed migration SHALL prevent the registry from starting and SHALL leave existing data intact.

#### Scenario: Fresh database migrates once
- **WHEN** the stack starts against an empty database
- **THEN** migrations run once and the registry starts afterwards

#### Scenario: Repeat startup is a no-op
- **WHEN** the stack is started again with no pending migrations
- **THEN** the migration job succeeds without changing data

#### Scenario: Failed migration blocks startup
- **WHEN** a migration exits non-zero
- **THEN** the registry does not start and the failure is visible in Compose logs

### Requirement: Persistence and reset
Database data and package content SHALL be stored in named volumes and SHALL survive `docker compose down` and image upgrades. `docker compose down -v` SHALL be the documented destructive reset.

#### Scenario: Data survives restart
- **WHEN** a package is published, the stack is stopped with `down` and started again
- **THEN** the package is still listed and installable

#### Scenario: Reset removes data
- **WHEN** the stack is stopped with `down -v` and started again
- **THEN** the catalogue is empty

### Requirement: Configuration and secrets
Deployment configuration SHALL come from `deploy/.env`, and `.env.example` SHALL list every required variable with safe placeholders. Secrets SHALL NOT be committed or baked into images. By default only the registry port SHALL be published, bound to loopback; PostgreSQL SHALL NOT be published.

#### Scenario: Secret is not in the image
- **WHEN** the built registry image is inspected
- **THEN** no deployment secret or admin token is present

#### Scenario: Default exposure
- **WHEN** the stack starts with the example configuration
- **THEN** the registry listens on `127.0.0.1` and PostgreSQL has no host port

### Requirement: Upgrade and rollback
Images SHALL be referenced by pinned tags. An upgrade SHALL run pending migrations before the new registry starts. Rollback to the previous tag SHALL preserve data when the schema remains backward compatible.

#### Scenario: Upgrade preserves data
- **WHEN** the stack runs tag `v1`, a package is published, and the stack is upgraded to `v2`
- **THEN** the new registry starts after migrations and the package remains available

#### Scenario: Rollback preserves data
- **WHEN** the stack is rolled back from `v2` to `v1` with a backward-compatible schema
- **THEN** the registry starts and previously published data is available

### Requirement: Smoke verification
`deploy/smoke.sh` SHALL verify a running stack: `/healthz`, `/readyz`, catalogue access and an authenticated publish-and-search round trip with a fixture package. It SHALL exit non-zero and name the failed check.

#### Scenario: Healthy stack passes
- **WHEN** the smoke script runs against a ready stack
- **THEN** it exits `0` after all checks pass

#### Scenario: Unhealthy registry fails
- **WHEN** the registry is not ready
- **THEN** the script exits non-zero and reports which check failed
