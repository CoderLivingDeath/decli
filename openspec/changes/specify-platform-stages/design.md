# Design

## Context

See `proposal.md` — Why. This change writes 24 capability specs in one planning pass. Constraints that shape it:

- `docs/roadmap.md` already maps stages to changes and capability paths; `platform/contracts` and `platform/delivery` are the cross-cutting baseline.
- Stage 01 is implemented in `src/config`, `src/runtime`, `src/storage` and `src/build`, with 155 passing tests. Its specs must describe observed behaviour, not aspirations.
- Stages 02–07 are not implemented. Their specs are normative MVP targets taken from the roadmap, ADRs and concept, and must not imply that the features already exist.
- Four design questions were open at planning start and are now resolved in ADR-0008–0011: auth provider, registry database, client UI packaging and event schema versioning.
- OpenSpec specs describe observable behaviour; implementation choices belong in `design.md`, ADRs and stage-level changes.

## Goals / Non-Goals

**Goals:**

- One capability per roadmap row, with stable paths that later stage changes can extend through deltas.
- A stage-01 baseline accurate enough that regressions are detectable before stage 02 touches runtime behaviour.
- Future-stage requirements that are testable, provider-neutral where the decision is not made, and scoped to the MVP cut.
- The four stage-planning decisions recorded as ADRs and reflected in the affected specs.
- Consistent terminology across all 24 capabilities, so a "revision" or "blob" means the same thing everywhere.
- Strict OpenSpec validation with no warnings.

**Non-Goals:**

- Implementing any capability.
- Specifying deferred features (release channels, RBAC groups, editors, audit views, distributed workers, retry policies, multi-agent orchestration, advanced policy engines, CBOR before stage 07).
- Fixing manifest field lists, event payload schemas or API routes beyond what is needed to make behaviour observable.
- Rewriting `platform/contracts` or `platform/delivery`; these specs reference them instead of duplicating their invariants.

## Decisions

### D1. One capability per roadmap row

The 24 capabilities are exactly the paths in `docs/roadmap.md` §4 and `design.md` (D10) of `define-platform-roadmap`. Each owns a cohesive behaviour area and can evolve independently.

Alternatives: one capability per stage (rejected — too broad, every stage change would edit a catch-all spec); one capability per command or endpoint (rejected — too fine, produces unstable paths and duplicated rules). Consequence: stage changes must add requirements to the matching capability rather than create near-duplicates.

### D2. Stage 01 is specified as observed behaviour

`cli/config`, `cli/execution`, `cli/storages` and `cli/bundling` describe what the current runtime does: formats and `$include`, argv and binding rules, validators and hooks, storage lifecycle, and the ESM single-file build with its rejected options. They are the compatibility baseline for every later stage.

Alternatives: specify a redesigned core (rejected — would invent behaviour and conflict with tests); leave stage 01 unspecified (rejected — stage 02 deltas would silently redefine the grammar).

### D3. Future stages are normative targets, not status claims

Specs for stages 02–07 state required behaviour for the MVP named in the roadmap. They do not assert implementation, version numbers or dates. `docs/roadmap.md` remains the status source; a stage is implemented only when its change ships and its tests pass.

Alternatives: wait and write each spec inside its stage change (rejected by the user's choice for a single blueprint); mark future requirements as "proposed" (rejected — OpenSpec has no such state, and the text would be ambiguous). Consequence: reviewers must read these as targets, and stage changes convert them into verified behaviour.

### D4. Requirements are observable and single-behaviour

Each requirement states one contract with normative SHALL/MUST language; edge cases live in scenarios. Cross-cutting invariants from `platform/contracts` (local-first, offline, immutable revisions, transport neutrality, grammar compatibility) are referenced, not copied. Provider names, libraries and data structures are excluded.

Alternatives: prose descriptions per capability (rejected — untestable); copying contract text (rejected — duplicate sources of truth).

### D5. Shared terminology

The specs use one glossary:

| Term | Meaning |
|---|---|
| package | published archive plus manifest, referenced as `name@version` |
| manifest | root `manifest.json` with identity, files and signatures |
| digest | `sha256:<hex>` over content or manifest |
| revision | immutable content-addressed command or package state |
| blob | stored content file addressed by digest |
| install | local registration of a verified package revision |
| run | local execution of a pinned revision |
| step | one action in a workflow with an id and result |
| workflow | ordered steps plus persisted state |
| proposal | generated step suggestion, not yet validated |
| adapter | replaceable generator implementation |

Alternatives: per-capability vocabularies (rejected — contradictions across specs).

### D6. Resolved questions

All four stage-planning questions are resolved by ADRs:

- **Registry authentication:** static API tokens behind a pluggable provider interface (`registry/auth`, ADR-0008).
- **Registry persistence:** PostgreSQL from stage 02 (ADR-0009); the client store stays SQLite.
- **Client UI packaging:** a separate versioned static bundle, downloaded on demand, verified and cached locally (ADR-0010).
- **Event-schema versioning:** a `stream.hello` handshake with a SemVer protocol version and capability list; same major required, additive minor evolution (ADR-0011).

Alternatives: leaving these questions to each stage change (rejected — they block stage planning and would produce incompatible formats).

### D7. Verification strategy

Verification is static and repeatable:

1. `openspec validate specify-platform-stages --strict` passes with no warnings.
2. Every capability path in the proposal exists as `specs/<path>/spec.md`, and no extra capability is present.
3. Stage-01 specs are checked against the current tests and behaviour (`bun test tests`, `bun run validate:examples`); any mismatch means the spec or the baseline is wrong.
4. Cross-spec scan for duplicated requirement headers, conflicting exit codes and inconsistent terms.
5. Resolved decisions in ADR-0008–0011 match the affected specs: API tokens behind a provider, PostgreSQL registry metadata, separately downloaded UI bundle, and `stream.hello` with SemVer.
6. No spec claims an unimplemented stage is available.

## Risks / Trade-offs

- **Future specs drift from implementation** → stage changes must use MODIFIED deltas and update the roadmap status; drift is caught at stage review.
- **Over-specification blocks design** → requirements stay at observable MVP behaviour; deferred items are excluded by the roadmap.
- **Stage-01 spec diverges from code** → verification task compares specs with tests and reference examples before archive.
- **Duplicated or conflicting rules across 24 files** → glossary plus a cross-spec scan; cross-cutting rules stay in `platform/contracts`.
- **Readers mistake targets for shipping features** → the proposal and this design state that stages 02–07 are targets, purpose sentences describe capability scope, and `docs/roadmap.md` remains the status source.
- **Archive creates 24 main specs at once** → paths follow the roadmap, so ownership and future deltas are predictable.

## Migration Plan

1. Land this change: specs plus the roadmap, architecture, ADR, AGENTS and README updates; no runtime code changes.
2. Archive after review; the 24 deltas become main specs.
3. Stage 02–07 changes extend the relevant capabilities with ADDED/MODIFIED deltas and must not redefine `platform/contracts`.
4. The stage-01 specs in this change replace the planned `backfill-core-specs`; the roadmap already points stage 01 at this change. Archive before stage-02 changes.
5. Rollback before archive is a revert of the change directory.

## Open Questions

None. All four stage-planning questions are resolved in ADR-0008 through ADR-0011.
