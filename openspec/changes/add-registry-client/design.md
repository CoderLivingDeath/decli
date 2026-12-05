# Design

## Context

See `proposal.md` — Why. The registry service, package verification and Docker deployment exist; the CLI only runs local configs. The main specs already describe install, cache, auth and catalogue behaviour, but not the client command surface, packaging command, download endpoint or installed-run model. This design adds the smallest end-to-end path: pack a config, publish it, install it and run it.

## Goals / Non-Goals

**Goals:**

- `decli pack` produces a signed package from a normal config.
- `decli publish`, `login`, `logout`, `search` talk to the registry.
- `decli install`, `list`, `uninstall`, `run` work from a local store under `DECLI_HOME`.
- Installed commands run through the existing `runCli` runtime without changing config semantics.
- Registry exposes archive download for install.
- Tests cover packaging, store, auth and an HTTP round trip.

**Non-Goals:**

- Web UI, channels, RBAC, background updates, garbage collection.
- Sandboxing installed handlers.
- Publishing TS configs with inline functions.
- Multi-registry search aggregation or dependency resolution between packages.
- Signing-key generation UI; tests provide fixture keys.

## Decisions

### D1. Platform verb dispatch

`src/bin/decli.ts` checks the first positional token against the reserved set `pack`, `publish`, `login`, `logout`, `search`, `install`, `list`, `uninstall`, `run`. It dispatches to the platform layer only when the token matches and `resolve(cwd, token)` does not exist. Otherwise the existing `runProgram` path is used. `build` keeps its existing branch.

Alternatives: always treat the verb as a command (rejected — breaks configs named `run`); separate binary (rejected — two install paths).

### D2. Client home and store

`DECLI_HOME` defaults to `~/.decli`. It contains:

- `credentials.json` — `{registries: {[url]: {token}}}`;
- `store.db` — SQLite via `bun:sqlite`;
- `blobs/<sha256>.tar.gz` — content-addressed archives;
- `apps/<name>/<version>/` — extracted packages.

Tables: `installs(name, version, digest, revision, entry, path, installed_at, primary key(name, version))` and `blobs(digest, path, size, primary key(digest))`.

Alternatives: JSON index (rejected — concurrent writes and crash recovery); no extraction, run from archive (rejected — handler imports need files on disk).

### D3. Pack pipeline

`decli pack`:

1. Load and validate the config with the existing loader/schema.
2. Reject inline functions anywhere in handlers, validators or hooks.
3. Serialize the resolved config to `decli.json`.
4. Collect every `./path#export` reference, resolve it relative to the config directory, reject paths outside that directory, and copy each file preserving its relative path.
5. Add `--include` files.
6. Build `files[]` with size and SHA-256, compute the manifest digest over canonical JSON excluding `signatures` and `revision`, set `revision` to the digest.
7. Sign the digest with the Ed25519 PKCS#8 key from `--key`/`DECLI_SIGNING_KEY`.
8. Write a deterministic `tar.gz` with `manifest.json`, `decli.json` and copied files.

`createdAt` and archive entry times use `SOURCE_DATE_EPOCH` when set.

Alternatives: publish directly from a config (rejected — publish should accept a reviewable artifact); include `node_modules` (rejected — handlers must be self-contained or declared).

### D4. Registry client

A small `fetch` wrapper provides `search`, `getPackage`, `getVersion`, `download`, `publish` and `login`-related errors. The base URL comes from `--registry`, `DECLI_REGISTRY` or `http://127.0.0.1:8080`. The token comes from `--token` or `credentials.json`.

Publish sends the archive bytes with `Authorization: Bearer` and `Content-Type: application/gzip`. Errors map to exit code `1` with the registry's `error.message`.

### D5. Archive download endpoint

`GET /v1/packages/{name}/{version}/download` reads `versions.archive_path` and streams the file with `Content-Type: application/gzip` and `X-Decli-Digest`. It is public, like catalogue reads.

### D6. Install

- Local archive: read bytes, parse and verify the manifest, every file digest, the manifest digest and, when `DECLI_TRUSTED_KEYS` is configured, at least one trusted signature.
- Registry reference: resolve metadata, download the archive, compare `X-Decli-Digest` with metadata, then verify the archive locally.
- Write the blob, extract to `apps/<name>/<version>` via `Bun.Archive.extract`, verify `manifest.entry` exists, then insert metadata in one transaction.
- Reinstalling the same version is idempotent.

### D7. Run

`decli run name[@version] <command> ...`:

1. Resolve the installed version (exact, or the highest installed for the name).
2. Verify the blob digest.
3. Call `runCli({configPath: <install>/<entry>, argv})`.
4. Return the runtime's exit code.

No registry request is made. The installed config's handler refs resolve relative to itself.

### D8. Auth storage

`login <registry> --token <token>` writes the token under `DECLI_HOME/credentials.json` keyed by normalized URL. `logout` removes it. `--token` on publish is ephemeral. The file is never placed in the project and the token is never printed.

### D9. Tests

- Unit: pack a fixture config, verify manifest/files/signature; install local archive; list/uninstall; run a fixture command.
- HTTP: start a test registry with `Bun.serve`, publish through the client, search, download, install and run.
- Remote: repeat the round trip against the Compose registry on `myContabo-1`.
- Existing `bun test tests` and `tsc --noEmit` stay green.

## Risks / Trade-offs

- **TS configs with inline functions** → pack rejects them explicitly; file-based TS configs are normalized to JSON.
- **Signature verification duplication** → the client verifies the same canonical digest rules as the registry; shared fixtures keep them aligned.
- **`DECLI_HOME` on Windows** → use `os.homedir()` and `node:path`; tests use a temp directory.
- **SemVer `latest`** → implement a small comparator for non-prerelease versions; full ranges are out of scope.
- **Token leakage** → never print tokens; errors include status and message only.
- **Extraction safety** → reject path traversal before extraction and rely on the verified file list.
- **Archive size** → publish and install read the whole archive into memory; document the MVP limit.

## Migration Plan

1. Add the client modules and dispatch; existing configs continue to work.
2. Add the download endpoint and registry tests.
3. Pack and publish a fixture, install it into a temp home and run it.
4. Run the same flow against the Compose registry on `myContabo-1`.
5. Rollback: remove the dispatch branch and `src/platform`; existing runtime is untouched.

## Open Questions

None blocking. Garbage collection, signature policy enforcement for install and multi-registry configuration are deferred.
