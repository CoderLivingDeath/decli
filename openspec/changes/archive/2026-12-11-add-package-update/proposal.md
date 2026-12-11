# Proposal

## Why

Stage 02 ships installation of an exact version or `latest`, but updating an installed package means running `install` again by hand. ADR-0006 reserves `update` in the platform verb set, and the roadmap defers both package updates and release channels after the stage-02 MVP. Without channels, a prerelease can only be selected by an exact version, and there is no way to ask for the newest beta.

## What Changes

- Add `decli update <name>[@version] [--channel stable|beta]` and `decli update --all`; add `update` to the reserved platform verbs.
- Store a release channel (`stable` or `beta`) on every published version. The channel is derived from the version: prerelease versions are `beta`, everything else is `stable`.
- Resolve the `beta` channel to the highest published version, including prereleases; `stable` and `latest` keep resolving to the highest stable version. Exact `name@version` resolution is unchanged.
- Keep the installed working version active when an update fails: the new archive is downloaded and verified before the store is touched, and metadata is still committed in one transaction.
- Print the previous and new version with the new digest; a repeated update reports `is up to date`.
- Cover update, idempotency, unknown and not-installed packages, failed update rollback and channel resolution with tests.
- Record the new behaviour in `distribution/client` and `registry/catalog` deltas and update the client command documentation.

**BREAKING**: none. Exact installs, pinned `run name@version`, exit codes and the existing `decli <config> <command>` grammar keep their behaviour. `update` is recognized only when no file exists at that path, like the other platform verbs.

Out of scope: OIDC, S3 storage, web UI changes, automatic background updates, update policies beyond the two channels, and dependency resolution between packages.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `distribution/client`: adds the `update` verb, channel selection and update output/failure semantics.
- `registry/catalog`: exposes the release channel in version metadata and resolves per-channel latest versions.

## Impact

- `apps/client/src/platform/commands.ts`: the `update` command and shared archive installation helper.
- `apps/client/src/platform/registry-client.ts`: rename-aware channel resolution for `latest`, `stable` and `beta`.
- `apps/registry/src/catalog.ts`, `apps/registry/src/publish.ts`, `apps/registry/migrations/004_release_channels.sql`: channel metadata and latest resolution.
- `tests/platform/update.test.ts`, `apps/registry/tests/unit.test.ts`, `apps/registry/tests/integration.test.ts`.
- `docs/commands.md`, `docs/registry-client.md`, `README.md`, `docs/roadmap.md`.
- No new dependencies and no changes to the config schema or runtime.
