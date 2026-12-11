# Design

## Context

See `proposal.md` — Why. The registry stores immutable version rows and the client store keeps every installed version in its own directory. `resolveInstall` already prefers the highest stable version for an unpinned `run`. The missing pieces are a channel attribute, channel-aware latest resolution and a command that compares the installed version with a registry target before installing it.

## Goals / Non-Goals

**Goals:**

- `decli update` works for one package or all installed packages.
- The registry metadata states the channel of each version.
- `stable` and `beta` resolve to concrete versions; exact references ignore channels.
- A failed update never removes or replaces the working installation.
- Output names the old version, the new version and the digest.
- Tests run without external services except the existing PostgreSQL-gated registry integration suite.

**Non-Goals:**

- More than two channels, per-package channel subscriptions or stored channel preferences.
- Background checks, update notifications and automatic updates.
- Deleting superseded installed versions.
- Web UI channel display.

## Decisions

### D1. Channel is derived and persisted

`channelOf(version)` returns `beta` when the version has a prerelease suffix and `stable` otherwise. `publishPackage` writes the result to `versions.channel`; migration `004_release_channels.sql` adds the column with a `stable` default, backfills existing prereleases to `beta` and indexes `(package_name, channel, hidden, published_at)`.

Alternatives: a client-supplied channel field in the manifest (rejected — two sources of truth for the same rule); no column, compute on read (rejected — channel metadata could not evolve independently of version syntax).

### D2. Resolution per channel

`stable` and `latest` consider only versions whose channel is `stable`. `beta` is cumulative: it considers every visible version, so a stable release newer than all prereleases still wins on the beta channel. The client filters the package details it already fetches, so no new endpoint is required. Exact references bypass channels and keep resolving the named version, including hidden versions.

### D3. Update resolves before it installs

`update <name>[@version]` requires at least one installed version of `name`. It compares the target metadata with the highest installed version: equal version and digest is an idempotent `is up to date`; an older target is rejected as an unsupported downgrade; otherwise the archive is downloaded and installed.

Alternatives: deleting the old version first (rejected — breaks rollback); auto-selecting a channel per installed package (rejected — no stored preference in scope).

### D4. Failure keeps the working version

The download digest is compared with registry metadata, and `verifyArchive` validates every file and the signature policy before `installArchive` runs. `installArchive` writes blobs first and commits metadata in one transaction, so a failure before the commit leaves the previous install record and directory runnable. A failed update prints the error and exits `1`.

### D5. `--all`

`--all` collects distinct installed package names, updates each on the selected channel, reports per-package errors and continues, then exits `1` if any package failed. An empty store prints `no packages installed` and exits `0`.

### D6. Output and pinned run

Each successful update prints `updated <name> <old> -> <new> <digest>`; up-to-date prints `<name>@<version> is up to date <digest>`. Older versions stay installed, so `run <name>@<old>` keeps working and the default `run <name>` still selects the highest stable installed version.

## Risks / Trade-offs

- **Beta is not the default run target** → `run name` keeps resolving the highest stable version; a beta installed by update is run with `run name@version`. This preserves pinned-run behaviour and is documented.
- **Downgrade rejection** → rolling back to an older version needs `install name@version`; update deliberately refuses to move backwards.
- **Disk growth** → superseded versions are kept; cleanup stays in `distribution/cache` and is not part of this change.
- **Legacy rows** → the migration backfills prerelease versions; the default keeps stable rows valid.
- **Remote validation** → the update flow is exercised against the Compose registry on `myContabo-1` after local tests.

## Migration Plan

1. Apply migration 004; existing versions become `stable` except prereleases, which become `beta`.
2. Deploy the registry before clients start requesting channels; older clients ignore the extra fields.
3. Add the client command; exact install and run paths are untouched.
4. Rollback: revert the client and registry code. The extra column is inert and can stay; no stored data is rewritten.
