# Tasks

## 1. Capability inventory

- [x] 1.1 Compare the 24 capability paths in `proposal.md` with `docs/roadmap.md` §4 and the files under `specs/`; verify the count is 24, every listed path has `spec.md`, and no extra capability exists.
- [x] 1.2 Verify every spec has a `## Purpose` of at least 50 characters, at least one `### Requirement:`, and at least one `#### Scenario:` with both WHEN and THEN; record any file that fails.

## 2. Stage 01 baseline accuracy

- [x] 2.1 Check `cli/config` and `cli/execution` against `src/config/schema.ts`, `src/config/formats.ts`, `src/runtime/parse.ts` and `src/runtime/bind.ts`; verify each stated rule is observable in code or tests, and correct the spec where it diverges.
- [x] 2.2 Check `cli/storages` and `cli/bundling` against `src/storage/` and `src/build/`; verify lifecycle, base paths, rejected bundle options and embedded-run behaviour match, correcting the spec where needed.
- [x] 2.3 Run `bun test tests`, `bun x tsc --noEmit`, `bun run validate:examples` and the bundle example from `examples/bundle/`; verify all pass and no stage-01 requirement contradicts the results.

## 3. Cross-spec consistency

- [x] 3.1 Scan all 24 specs for the glossary terms package, manifest, digest, revision, blob, install, run, step, workflow, proposal and adapter; verify each is used with the single meaning defined in `design.md` (D5).
- [x] 3.2 Scan for exit codes and failure classes; verify they agree with `platform/contracts` (`0` success, `1` runtime failure, `2` usage or specification error) and no spec introduces a conflicting code.
- [x] 3.3 Verify no spec claims a stage 02–07 capability is already available; check purpose and requirement wording against `docs/roadmap.md` statuses and correct any status claim.

## 4. Scope boundaries

- [x] 4.1 Verify deferred features are absent: release channels, RBAC groups, OIDC/SSO implementation, config/TypeScript editors, audit views, distributed workers, retry policies, multi-agent orchestration and advanced policy engines; remove any accidental requirement that specifies them.
- [x] 4.2 Verify the resolved decisions are reflected consistently: API tokens behind a provider interface (`registry/auth`), PostgreSQL as the only registry database (no server SQLite), a separately downloaded and cached UI bundle (`web/client-ui`), and a `stream.hello` SemVer handshake (`streaming/events`); check that ADR-0008–0011 and the specs agree.
- [x] 4.3 Verify stage 01 specs introduce no new runtime behaviour beyond the current implementation; any requirement without a matching test or observable behaviour is either removed or flagged for `backfill-core-specs`.

## 5. Validation

- [x] 5.1 Run `openspec validate specify-platform-stages --strict` and verify the change is valid with no warnings.
- [x] 5.2 Run `git status --short` and verify the change touches only `openspec/`, `docs/roadmap.md`, `docs/platform-architecture.md`, `docs/adr/`, `AGENTS.md` and `README.md`; verify no `src/`, `tests/`, `spec/` or `examples/` changes, and run `bun test tests` to confirm 155 tests still pass.
- [x] 5.3 Re-read `proposal.md`, `design.md` and the 24 specs together; verify the capability list, stage grouping and deferred boundaries agree, and correct any mismatch.

## Workflow follow-up

- Archive the change after review so the 24 capabilities become baseline main specs.
- Update `docs/roadmap.md` to mark the stage-01 spec backfill as covered by this change, and point stage rows at their capability specs.
- Start the stage-02 changes (`add-package-manifest`, `add-local-package-client`, `add-registry-service`) as separate OpenSpec changes that extend these specs.
