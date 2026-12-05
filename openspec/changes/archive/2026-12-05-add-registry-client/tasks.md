# Tasks

## 1. Client foundation

- [x] 1.1 Add `src/platform/home.ts` with `DECLI_HOME` resolution, credential load/save and registry URL normalization; verify tests use a temp home and no files land in the project.
- [x] 1.2 Add `src/platform/dispatch.ts` and wire it into `src/bin/decli.ts`; verify `decli run` still resolves a file named `run` and `decli install` dispatches to the platform command.

## 2. Package building

- [x] 2.1 Implement `src/platform/pack.ts`: load/validate a config, reject inline functions, normalize to `decli.json`, collect handler/validator refs and `--include` files; verify a fixture package contains every file.
- [x] 2.2 Implement manifest creation, canonical digest, `SOURCE_DATE_EPOCH`, Ed25519 signing and deterministic `tar.gz` output; verify two packs with the same timestamp produce the same digest.

## 3. Registry client and download endpoint

- [x] 3.1 Add `GET /v1/packages/{name}/{version}/download` to `apps/registry` with `Content-Type: application/gzip` and `X-Decli-Digest`; verify bytes and header against metadata.
- [x] 3.2 Implement `src/platform/registry-client.ts` for search, metadata, download and publish; verify errors map to exit code `1` with the registry message.

## 4. Local store and install

- [x] 4.1 Implement `src/platform/store.ts` with SQLite metadata, content-addressed blobs and per-version extraction; verify reinstall is idempotent and `list` shows versions with digests.
- [x] 4.2 Implement `decli install` for local archives and registry references, including digest and optional trusted-signature verification; verify a tampered archive is rejected and no record is written.
- [x] 4.3 Implement `decli uninstall`; verify one version can be removed while another remains runnable.

## 5. Run

- [x] 5.1 Implement `decli run` version resolution, blob integrity check and `runCli` invocation with the installed entry; verify a fixture command runs offline.
- [x] 5.2 Verify a corrupted blob is refused with exit code `1` and an integrity message.

## 6. Tests and verification

- [x] 6.1 Add unit tests for pack, store, credentials and version selection; verify they run without a network or database.
- [x] 6.2 Add an HTTP round-trip test with an in-process registry: pack → publish → search → install → run; verify exit codes and output.
- [x] 6.3 Run the full flow against the Compose registry on `myContabo-1`; verify publish, install and run succeed.
- [x] 6.4 Run `bun test tests`, `bun x tsc --noEmit` and `openspec validate add-registry-client --strict`; verify all pass.

## 7. Documentation

- [x] 7.1 Document `pack`, `publish`, `login`, `search`, `install`, `list`, `uninstall` and `run` in `README.md` or a dedicated `docs/registry-client.md`; verify each documented command runs as written.
- [x] 7.2 Add the client commands to `AGENTS.md`; verify the documented registry and home variables are accurate.

## Workflow follow-up

- Archive the change after the remote round trip passes.
- Defer garbage collection, signature-policy hardening and multi-registry support to later changes.
