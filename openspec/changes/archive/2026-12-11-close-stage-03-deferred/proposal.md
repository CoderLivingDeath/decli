# Proposal

## Why

Stage 03 lists four deferred items: UI preloading during install, a configuration and TypeScript editor, audit screens and a form designer. The stage MVP is archived and its exit criteria are met, but the deferred list still carries the original "after the stage 03 MVP" wording without a decision, so it neither closes the items nor says when they return. Two of them are small and directly remove the first-launch and audit-visibility gaps the MVP left; the other two are full editing surfaces that need their own changes.

## What Changes

- Preload a compatible UI build during `decli install` when a UI source is configured, so the first `decli ui` launch works offline. A failed preload warns and does not change the install result.
- Add an administrator audit view to the server UI at `/ui/audit` with actor, action, package, version and time, plus a package filter.
- Record the configuration/TypeScript editor and the form designer as deferred to separate changes after stage 07, because both need editing surfaces and conflict handling outside the current spec.
- Update the roadmap so every stage 03 deferred item names its outcome: implemented or deferred with a return point.

Out of scope: streaming and workflow changes, a visual config editor, a form designer, and changing stage 03 exit criteria.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `web/client-ui`: UI preload during `decli install`.
- `web/package-admin`: audit log view for administrators.

## Impact

- `apps/client/src/platform/commands.ts`: preload after a successful install; `--ui-source` accepted by `decli install`.
- `apps/registry/src/catalog.ts`, `apps/registry/src/web.ts`: audit query and `/ui/audit` page.
- Tests: install preload (online, offline failure, flag precedence, offline reuse) and the audit route/rendering.
- `docs/roadmap.md`, `docs/commands.md`, `docs/registry-client.md`, `README.md`, `apps/registry/README.md`.
- No new dependencies, database migrations, stage changes or exit criteria changes.
