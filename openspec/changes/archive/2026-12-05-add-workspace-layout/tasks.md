# Tasks

## 1. Workspace manifests

- [x] 1.1 Add Bun workspaces (`apps/*`, `packages/*`) to the root `package.json`, create `packages/schema/package.json`, `packages/core/package.json` and `apps/client/package.json`; verify `bun install` links all `@decli/*` packages.
- [x] 1.2 Move dependencies to `packages/schema` and declare workspace dependencies in core and client; verify there are no duplicate runtime dependencies at the root.

## 2. File moves

- [x] 2.1 Move `src/config` to `packages/schema/src` and add the schema index; verify schema unit tests can import it.
- [x] 2.2 Move `src/runtime`, `src/storage`, `src/build`, `src/index.ts` and `src/validate.ts` to `packages/core/src`; verify no file remains under `src/`.
- [x] 2.3 Move `src/platform` and `src/bin/decli.ts` to `apps/client/src`; verify the root bin points to the new entry.

## 3. Imports and API

- [x] 3.1 Replace config imports with `@decli/schema` and core imports in the client with `@decli/core`; verify no cross-package relative imports remain.
- [x] 3.2 Keep the public API and `decli` self-import working by exporting the core entry from the root package; verify a handler can still `import type { RunContext } from "decli"`.

## 4. Scripts and tests

- [x] 4.1 Update root scripts, `Makefile`, README and AGENTS command paths; verify each documented command runs.
- [x] 4.2 Update all test imports to the new package paths; verify `bun test tests` passes with the same pass/skip counts.

## 5. Verification

- [x] 5.1 Run `bun x tsc --noEmit` and verify it is clean.
- [x] 5.2 Run `bun run validate:examples` and verify 4/4 examples pass.
- [x] 5.3 Run the CLI from the new bin path (`--help`, a config command) and `decli build`; verify output and exit codes match the previous behaviour.
- [x] 5.4 Run registry unit tests and verify they pass.

## 6. Documentation

- [x] 6.1 Update `AGENTS.md` layout, `README.md` structure and `docs/development.md` paths; verify links and commands.
- [x] 6.2 Commit the mechanical migration and verify `git status` is clean.

## Workflow follow-up

- Archive the change after the verification tasks pass.
- Start Server Web UI planning in `apps/server-web` after the workspace is stable.
