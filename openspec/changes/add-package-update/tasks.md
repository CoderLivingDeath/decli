# Tasks

## 1. Registry channels

- [x] 1.1 Add migration `004_release_channels.sql` with the `versions.channel` column, prerelease backfill and channel index.
- [x] 1.2 Derive the channel in `publishPackage` and expose it in version metadata; verify an exact version still resolves by version alone.
- [x] 1.3 Resolve `latest` per channel in `listPackages`: `latestVersion` stays stable, `latestBeta` includes prereleases.
- [x] 1.4 Add pure channel-resolution unit tests and PostgreSQL-gated catalogue assertions.

## 2. Client update command

- [x] 2.1 Add `update` to `PLATFORM_VERBS` and implement `decli update <name>[@version]` and `--all` with `--channel`.
- [x] 2.2 Resolve `latest`, `stable` and `beta` in the registry client; keep exact versions channel-free.
- [x] 2.3 Download and verify the archive before touching the store; reject downgrades and unknown or not-installed packages explicitly.
- [x] 2.4 Print `updated <name> <old> -> <new> <digest>` and make a repeated update idempotent.

## 3. Tests

- [x] 3.1 Cover update, repeated update, unknown package, not-installed package, failed download rollback and stable/beta resolution.
- [x] 3.2 Verify a failed update leaves the previous version runnable.
- [x] 3.3 Run `bun test tests`, `bun test apps/registry/tests`, `bun x tsc --noEmit` and `bun run validate:examples`.
- [x] 3.4 Run the update flow against the registry on `myContabo-1`.

## 4. Documentation

- [x] 4.1 Update `docs/commands.md`, `docs/registry-client.md`, `README.md` and the stage-02 roadmap entries.

## Workflow follow-up

- Archive the change after review and remote validation.
