# Proposal

## Why

The repository is still one Bun package with all runtime, client and build code under `src/`. Stage 03 adds two web apps and a registry service, so continuing in one package would make ownership, dependencies and build targets unclear. The migration is mechanical: split the existing code into workspaces without changing behaviour.

## What Changes

- Enable Bun workspaces at the repository root.
- Create `packages/schema` (`@decli/schema`) for configuration formats and the Zod schema.
- Create `packages/core` (`@decli/core`) for runtime, storages, build and the public API.
- Create `apps/client` (`@decli/client`) for the `decli` bin and registry client commands.
- Update package manifests, TypeScript config, scripts and tests to the new paths.
- Preserve the existing `decli` bin, public exports and runtime behaviour.
- Keep `apps/registry` and `deploy/` unchanged.

**BREAKING**: none. No spec-level behaviour changes; this change declares `skip_specs`.

Out of scope: new features, Web UI, streaming runtime, workflow.

## Capabilities

### New Capabilities
- None.

### Modified Capabilities
- None. Paths and package boundaries change; observable behaviour does not.

## Impact

- Root `package.json`, `tsconfig.json`, `Makefile`, `AGENTS.md`, README command paths and tests.
- New workspace packages and dependency links; Docker build for the registry is unaffected.
- Rollback is a revert of the mechanical change.
