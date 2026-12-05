# Tasks

## 1. Schema and data layer

- [x] 1.1 Add `002_web_admin.sql` with package visibility, version hidden state and `audit_log`; verify migrations apply from scratch and from `001`.
- [x] 1.2 Extend `catalog.ts` with visibility-aware listing and details, stable `latest` resolution, exact hidden-version reads, visibility/hiding mutations and audit writes.
- [x] 1.3 Bootstrap the admin token with `publish` and `admin`; verify an admin can publish and administer while a publish-only token cannot administer.

## 2. Web interface

- [x] 2.1 Add `web.ts` with escaped HTML layout, catalogue, search, package details, login, publish and error rendering.
- [x] 2.2 Add cookie-based login/logout and protect publication and administration routes; verify anonymous publish and admin actions are refused.
- [x] 2.3 Add publish upload handling with validation and verification error display; verify a successful upload appears on the package page.
- [x] 2.4 Add visibility, hide/unhide and deletion-attempt routes; verify hidden versions disappear from `latest` but remain installable by exact version.

## 3. HTTP and API integration

- [x] 3.1 Wire `/ui` routes into `server.ts` without changing `/v1` response shapes.
- [x] 3.2 Apply visibility to `/v1` reads: anonymous catalogue and details exclude internal packages; authenticated callers can install internal packages.
- [x] 3.3 Preserve existing health, readiness, publish, download and error behaviour.

## 4. Tests

- [x] 4.1 Add unit tests for HTML escaping, catalogue and package rendering, signature state and admin controls.
- [x] 4.2 Add PostgreSQL integration tests for latest resolution, visibility, hiding, exact hidden install reads and audit records.
- [x] 4.3 Add an HTTP test for anonymous catalogue access, login, publish and admin mutation; keep it skipped without `DATABASE_URL`.

## 5. Documentation and verification

- [x] 5.1 Update `apps/registry/README.md`, `docs/registry-client.md` and `docs/roadmap.md` for the server UI and visibility semantics.
- [x] 5.2 Run registry tests, the full test suite and `bun x tsc --noEmit`; verify all pass.
- [x] 5.3 Run the PostgreSQL integration suite against `myContabo-1` and verify UI/admin scenarios.
- [x] 5.4 Commit the change and verify `git status` is clean.

## Workflow follow-up

- Archive the change after verification.
- Plan the Client Web UI (`add-client-web-ui`) next.
