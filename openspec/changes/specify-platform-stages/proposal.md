# Proposal

## Why

The roadmap defines seven stages, but only cross-cutting invariants are specified (`platform/contracts`, `platform/delivery`). Stage 01 has no baseline capability specs at all, and stages 02–07 exist only as prose, tables and ADRs. Without capability-level requirements, every stage change would invent its own manifest fields, install semantics, event rules and UI behaviour, and reviewers would have no stable contract to compare implementations against. This change front-loads the normative deltas for every stage so later changes become additive and reviewable.

## What Changes

- Add delta specs for all 24 capabilities named in the roadmap, grouped by stage:
  - stage 01 — the existing runtime, specified as a baseline;
  - stage 02 — package format, local client and registry;
  - stage 03 — client and server web interfaces;
  - stage 04 — streaming events, assembler and revisions;
  - stage 05 — workflow steps and state;
  - stage 06 — adaptive generation;
  - stage 07 — CBOR, YAML and XML SFC distribution.
- Each spec states observable behaviour only: inputs, outputs, errors, compatibility and acceptance scenarios. Implementation choices stay in `design.md` and the ADRs.
- Stage-01 specs describe today's implemented behaviour; stages 02–07 specs describe the normative MVP target from `docs/roadmap.md`. No spec claims that a later stage is already implemented.
- **BREAKING**: none. No runtime, schema, build or UI code changes.

Out of scope for this change: implementing any capability, deferred features (release channels, RBAC groups, editors, CBOR before stage 07), and code or dependency changes. The four stage-planning questions are resolved in this change (ADR-0008 through ADR-0011) and recorded in the affected specs.

## Capabilities

### New Capabilities

Stage 01 — baseline:

- `cli/config`: configuration formats, `$include`, schema validation and cross-format equivalence.
- `cli/execution`: invocation grammar, argv parsing, binding, validators, hooks, help and exit codes.
- `cli/storages`: storage kinds, base paths, lifecycle, cleanup and storage validation.
- `cli/bundling`: single-file ESM build, embedded spec and bundle restrictions.

Stage 02 — distribution:

- `distribution/package-format`: package archive, manifest, digests and version references.
- `distribution/install`: install, list, run and uninstall from archives or registry references.
- `distribution/cache`: local metadata database and content-addressed blob store.
- `registry/catalog`: package catalog, versions, search and immutable publication metadata.
- `registry/publishing`: publish flow, integrity and signature verification, duplicate handling.
- `registry/auth`: token login/logout, credential storage and publish authorization.

Stage 03 — web interfaces:

- `web/client-ui`: loopback client UI, catalog, install/run, execution parity with CLI.
- `web/forms`: form generation from the CLI specification.
- `web/server-ui`: server catalog, package details and publish view.
- `web/package-admin`: package version and visibility administration in the server UI.

Stage 04 — streaming:

- `streaming/events`: event envelope, sequence rules, namespaces and JSONL encoding.
- `streaming/assembler`: incremental application assembly, sealing and command registration.
- `streaming/revisions`: immutable revisions, digest verification and revision pinning.

Stage 05 — workflow:

- `workflow/steps`: linear step execution, failure handling and result capture.
- `workflow/state`: persisted workflow state, resume and run isolation.

Stage 06 — generation:

- `generation/next-step`: server-generated next step based on execution results.
- `generation/ai-adapter`: adapter contract for AI-assisted generation.

Stage 07 — extended distribution:

- `streaming/cbor`: CBOR sequences codec with envelope equivalence.
- `streaming/yaml`: YAML stream codec with safe parsing and envelope equivalence.
- `distribution/xml-sfc`: single-file XML application containing config and scripts.

### Modified Capabilities

- None. `openspec/specs/` is empty; every capability above is new.

## Impact

- OpenSpec: 24 delta specs plus planning artifacts. Documentation updated alongside: `docs/roadmap.md`, `docs/platform-architecture.md`, `docs/adr/`, `AGENTS.md` and `README.md`. No changes to `src/`, `tests/`, `spec/`, `examples/` or dependencies.
- After archive, these become baseline main specs. Later stage changes must extend them through delta specs instead of redefining behaviour.
- Stage-01 specs become the compatibility baseline: stage 02–07 changes must prove they preserve config formats, execution grammar and exit codes.
- The four stage-planning questions are resolved (ADR-0008–0011): API tokens behind a provider interface, PostgreSQL for the registry, a separately downloaded client UI bundle, and a SemVer `stream.hello` handshake. Affected specs and the roadmap reflect these decisions.
