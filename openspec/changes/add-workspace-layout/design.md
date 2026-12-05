# Design

## Context

See `proposal.md` — Why. The current runtime, schema, build, platform client and bin all live in `src/`. The registry already lives in `apps/registry` and does not import `src/`. Tests import `src` by relative path.

## Goals / Non-Goals

**Goals:**

- One workspace package per durable boundary: schema, core, client.
- Package imports (`@decli/schema`, `@decli/core`) instead of long relative paths across packages.
- Identical runtime behaviour, bin grammar, public API and exit codes.
- Tests, typecheck, examples and bundle build still pass.

**Non-Goals:**

- Extracting `packages/builder`, `packages/protocol` or web apps.
- Changing any schema, handler or storage semantics.
- Moving `apps/registry` or `deploy/`.

## Decisions

### D1. Package boundaries and file mapping

- `src/config/*` → `packages/schema/src/*`
- `src/runtime/*` → `packages/core/src/runtime/*`
- `src/storage/*` → `packages/core/src/storage/*`
- `src/build/*` → `packages/core/src/build/*`
- `src/index.ts` → `packages/core/src/index.ts`
- `src/validate.ts` → `packages/core/src/validate.ts`
- `src/platform/*` → `apps/client/src/platform/*`
- `src/bin/decli.ts` → `apps/client/src/bin/decli.ts`

Alternatives: keep `src` and add workspace wrappers (rejected — two sources of truth); move everything into one `packages/core` (rejected — schema is a separate dependency boundary).

### D2. Package names and exports

- `@decli/schema` exports the schema, formats and issues.
- `@decli/core` exports `runCli`, `runProgram`, `runEmbedded`, `loadConfig`, `validateConfig`, `buildBundle`, `buildCli`, handler and storage types.
- `@decli/client` is an application, not a library; its bin is the root `decli` bin.
- The root package keeps the name `decli` and re-exports the core entry for self-imports such as `import type { RunContext } from "decli"`.

### D3. Import strategy

Cross-package imports use workspace package names. Imports inside `packages/core/src/runtime`, `storage` and `build` stay relative. Platform code imports `@decli/schema` and `@decli/core`; tests import package names where possible.

Alternatives: relative paths across package directories (rejected — fragile and obscures boundaries).

### D4. Behaviour-preserving verification

1. `bun install` links workspaces.
2. `bun x tsc --noEmit`.
3. `bun test tests`.
4. `bun run validate:examples`.
5. `bun src/bin/decli.ts` path is replaced by `bun apps/client/src/bin/decli.ts`; run `--help` and a config command.
6. `decli build` still produces a working bundle.
7. Registry unit tests still pass.

Any behavioural change found during verification is a bug in the move, not a feature.

## Risks / Trade-offs

- **Circular package imports** → schema must not import core; core must not import client.
- **Self-import `decli` breaks** → keep a root export to the core entry.
- **Bun workspace linking** → run `bun install` after adding manifests; verify `node_modules/@decli/*`.
- **Docker build context** → registry Dockerfile only copies `apps/registry`, so it is unaffected.
- **Script drift** → update `package.json`, `Makefile`, README and AGENTS in the same change.
- **Test path drift** → update imports before running tests; no skipped suite.

## Migration Plan

1. Add manifests and workspace config.
2. Move files with `git mv`.
3. Rewrite imports and scripts.
4. `bun install`, typecheck and tests.
5. Run examples and bundle build.
6. Commit as one mechanical change; rollback = revert it.
