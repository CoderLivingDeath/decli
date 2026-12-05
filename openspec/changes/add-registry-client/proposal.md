# Proposal

## Why

The registry and the `decli` CLI are implemented but not connected. A user can publish a package only with a hand-written smoke script, and there is no command to search, install, list or run a published application. The specs describe the server side of publishing and the abstract install flow, but they do not define the client command surface, packaging command, registry configuration, credential storage path, archive download endpoint or the installed-package execution model. This change records those gaps and implements the first end-to-end path.

## What Changes

- Add a `distribution/client` capability: platform verbs, dispatch precedence, registry URL and credential configuration, search/publish output, and exit codes.
- Extend `distribution/package-format` with `decli pack`: load a configuration, collect handler and validator files, write a normalized config, build the manifest, sign it and emit a `tar.gz`.
- Extend `distribution/install` with the installed-package execution model: local archive or registry reference, version selection, `run` through the existing runtime, `list` and `uninstall`.
- Extend `registry/catalog` with the archive download endpoint the client needs.
- Implement `src/platform/` (packaging, registry client, local store, command dispatch) and wire it into `src/bin/decli.ts`.
- Add tests for packaging, local install, run, auth and registry round trips.

**BREAKING**: none. The existing `decli <config> <command>` grammar remains valid; platform verbs are recognized only when no file exists at that path.

Out of scope: web UI, release channels, RBAC, background updates, garbage collection, streaming, workflow and sandbox.

## Capabilities

### New Capabilities
- `distribution/client`: the client-facing command surface that connects the CLI to a registry and to the local package store.

### Modified Capabilities
- `distribution/package-format`: adds the `decli pack` producer contract and signing input.
- `distribution/install`: adds concrete install sources, version selection and the installed-package run model.
- `registry/catalog`: adds the archive download endpoint used by install.

## Impact

- New `src/platform/` modules, a `pack` command, platform dispatch in `src/bin/decli.ts`, and a `download` route in `apps/registry`.
- New local store under `DECLI_HOME` (default `~/.decli`) with SQLite metadata and content-addressed blobs.
- New environment variables: `DECLI_HOME`, `DECLI_REGISTRY`, `DECLI_SIGNING_KEY`, `DECLI_TRUSTED_KEYS`.
- No changes to the config schema or existing runtime semantics; installed applications run through the existing `runCli`.
- Tests cover the new commands; existing 162 tests must keep passing.
