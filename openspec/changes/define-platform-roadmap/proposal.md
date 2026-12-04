# Proposal

## Why

`decli` today is a working declarative CLI runtime: config loading in four formats, argv binding, validators, hooks, storages and single-file bundling. The wider platform described in the concept (registry, package client, streaming assembly, workflow engine, two web UIs) exists only as a long narrative document with Mermaid artefacts. Without an agreed architecture, stage order, package/event formats and compatibility rules, each future feature would invent its own incompatible manifest, revision and transport. This change converts the concept into a sequenced roadmap plus the durable contracts every later stage must honour.

## What Changes

- Add a platform roadmap document that defines seven ordered stages, each with an MVP cut, exit criteria, dependencies and explicit non-goals.
- Add a target architecture document: component responsibilities, repository layout (`apps/*`, `packages/*`), and how the existing `src/` runtime maps onto the future `packages/core` + `packages/schema` split.
- Record architecture decisions as ADRs: package archive and manifest format, revision/commit model, event protocol MVP (JSONL first, CBOR later), signature and trust model, local client storage layout, web stack, and the no-big-bang migration strategy.
- Define the ordered list of follow-up OpenSpec changes that will implement each stage, with their capability boundaries, so no stage becomes one giant change.
- Define cross-stage invariants as spec capabilities: local-first execution, offline operation, one spec for all interfaces, transport-agnostic events, execution of only complete/verified/authorized revisions, and backward compatibility of the existing CLI grammar and exit codes.
- No runtime, schema or build code changes. **BREAKING**: none.

Out of scope: implementing any stage, moving files into a monorepo, choosing concrete cryptography libraries, writing web UI code, and publishing anything to a real registry.

## Capabilities

### New Capabilities
- `platform/contracts`: the behaviour every stage must preserve — local-first and offline execution, a single normalized CLI specification across terminal/web/SDK/AI, codec- and transport-independent event semantics, immutable verified revision execution, and compatibility with the current `decli <config> <command>` grammar.
- `platform/delivery`: the staged delivery model itself — ordered stages, independently shippable scope, per-stage exit criteria and gates, and the rule that each stage ships as its own OpenSpec change with its own delta specs.

### Modified Capabilities
- None. `openspec/specs/` is currently empty, so there is no existing capability whose requirements change.

## Impact

- Documentation only: new files under `docs/` and a roadmap section referenced from `AGENTS.md` / `README.md`.
- OpenSpec: this change's specs become the baseline capabilities that every later change extends.
- No changes to `src/`, `tests/`, `spec/`, `examples/`, dependencies or published API.
- Downstream impact: the roadmap constrains the next changes (`add-package-manifest`, `add-local-package-client`, `add-registry-service`, `add-streaming-protocol`, `add-workflow-engine`), including their CLI grammar (`decli install|run|publish|search|login|ui`), which must coexist with the current `decli <config> <command>` form.
