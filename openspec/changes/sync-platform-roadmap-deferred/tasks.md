# Tasks

## 1. Roadmap cleanup

- [x] 1.1 Remove the `add-platform-test-harness` row from section 6 and note that `tests/platform` and `apps/registry/tests` already cover temporary directories, signed fixtures, the local registry and PostgreSQL integration tests; verify it no longer appears there as a planned task or table row.
- [x] 1.2 Add garbage collection of the client content-addressed store to the stage 02 deferred list with a return point and the `distribution/cache` reference; verify the item names both the scope and when it returns.
- [x] 1.3 Remove administrator API token issuance from the deferred list because the registry now implements issuance and revocation under `registry/auth`; verify the roadmap no longer lists it.
- [x] 1.4 Verify every deferred item in stages 01–07 and section 6 names a return stage or condition.

## 2. Consistency and validation

- [x] 2.1 Add the note in section 4 that no separate `add-platform-test-harness` change is required, matching the existing "not required" notes for superseded changes.
- [x] 2.2 Run `openspec validate sync-platform-roadmap-deferred --strict` and verify the change is valid.
- [x] 2.3 Confirm the diff touches only `docs/roadmap.md` and `openspec/changes/sync-platform-roadmap-deferred/`; verify `git status` is clean after the commit.

## Workflow follow-up

- Archive the change after review.
