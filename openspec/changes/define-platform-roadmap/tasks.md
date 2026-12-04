# Tasks

## 1. Roadmap document

- [x] 1.1 Create `docs/roadmap.md` with the seven stages from `design.md` (D2), each listing MVP scope, deferred items and testable exit criteria; verify the file contains all seven stages and every stage has an MVP and at least one exit criterion.
- [x] 1.2 Add the follow-up change table (stage → change name → capabilities) from `design.md` (D10) to `docs/roadmap.md`; verify every stage 01–07 appears at least once and each row names its capabilities.
- [x] 1.3 Document the CLI surface rule from `design.md` (D4) in `docs/roadmap.md`, including the reserved verb list and the `decli ./run` workaround; verify the rule is stated together with a compatibility example.

## 2. Target architecture document

- [x] 2.1 Create `docs/platform-architecture.md` describing component responsibilities (Core, Schema, Builder, Registry, Client, Streaming, Workflow, Protocol, Codecs, Transports, SDK, Web UIs) and their dependency direction; verify each component has a responsibility and no component depends on a later stage.
- [x] 2.2 Add the target repository layout (`apps/*`, `packages/*`) and the mapping from the current `src/` modules (`config/`, `runtime/`, `storage/`, `build/`, `bin/`) to the future packages; verify every current module directory appears in the mapping.
- [x] 2.3 Document the incremental workspace migration from `design.md` (D3): the mechanical move, preserved public API re-exports, and the rule that `packages/core` must stay Node-compatible; verify the doc names the preserved exports (`runCli`, `runProgram`, `loadConfig`, `validateConfig`, `buildBundle`).

## 3. Architecture decision records

- [x] 3.1 Create `docs/adr/` with an index and ADR-0001 (package archive and manifest), ADR-0002 (revision, digest and Ed25519 trust model), ADR-0003 (JSONL event envelope and codec ordering); verify each ADR has status, context, decision, alternatives and consequences.
- [x] 3.2 Add ADR-0004 (local client storage: SQLite metadata + content-addressed blob store) and ADR-0005 (web stack plus loopback-only client UI boundary); verify each records the rejected alternatives named in `design.md` (D8, D9).
- [x] 3.3 Add ADR-0006 (reserved platform verbs and config-path precedence) and ADR-0007 (incremental monorepo migration); verify both cite the compatibility requirement and the rollback step.

## 4. Project entry points

- [x] 4.1 Link `docs/roadmap.md`, `docs/platform-architecture.md` and `docs/adr/` from `README.md` and add a short roadmap pointer to `AGENTS.md`; verify every link target exists and resolves from the repo root.
- [x] 4.2 State in `AGENTS.md` that OpenSpec specs are the source of truth for platform behaviour and that roadmap edits go through OpenSpec changes; verify the statement names `openspec/specs/` and the `platform/delivery` rule.

## 5. Consistency and validation

- [x] 5.1 Cross-check stage names, change names, capability paths and MVP cuts between `docs/roadmap.md`, `docs/platform-architecture.md`, `design.md` and the delta specs; verify no stage or change appears with a different name in two places.
- [x] 5.2 Confirm the change is documentation-only: verify `git diff --stat` touches only `docs/`, `README.md`, `AGENTS.md` and `openspec/`, and that `bun test tests` still passes.
- [x] 5.3 Run `openspec validate define-platform-roadmap --strict` and verify it reports the change as valid with no strict warnings.

## Workflow follow-up

- Archive the change after review so `platform/contracts` and `platform/delivery` become baseline main specs.
- Start `backfill-core-specs` (stage 01) before any stage-02 planning that touches existing runtime behaviour.
