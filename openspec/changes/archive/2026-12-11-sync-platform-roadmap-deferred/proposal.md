# Proposal

## Why

`docs/roadmap.md` still lists `add-platform-test-harness` as future work "before stage 02", but stage 02 is archived and the test infrastructure it described already exists: `tests/platform` uses temporary app directories, generated signing keys and an in-process registry, and `apps/registry/tests` provides signed fixtures plus PostgreSQL integration tests gated by `DATABASE_URL`. The roadmap also omits garbage collection of the client blob store (`distribution/cache`). Administrator-issued API tokens (`registry/auth`) were listed as deferred too, but the registry now implements issuance and revocation, so that item is removed instead of deferred. The deferred list therefore contradicts both the delivered state and the specs.

## What Changes

- Remove `add-platform-test-harness` from section 6 and record that the harness is delivered by the existing test suites, so no separate change is planned.
- Add garbage collection of the content-addressed store to stage 02 with an explicit return point, and remove administrator token issuance from the deferred list because it is now implemented.
- Record that every deferred item names a return stage or condition.
- No stage is removed, merged or reordered, and no exit criteria change. Documentation only.

Out of scope: implementing garbage collection, changing test code, and changing any stage scope.

## Capabilities

### New Capabilities
- None.

### Modified Capabilities
- None. The roadmap is brought back in line with `platform/delivery`, `distribution/cache` and `registry/auth`; those requirements do not change. This change declares `skip_specs`.

## Impact

- `docs/roadmap.md` only.
- No code, tests, spec deltas, dependencies or public API changes.
