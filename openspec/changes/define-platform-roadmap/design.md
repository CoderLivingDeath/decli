# Design

## Context

See `proposal.md` for motivation. Current state that constrains the plan:

- The repository is a single Bun package. `src/config` (schema + formats), `src/runtime` (argv, bind, hooks, help, storage lifecycle), `src/storage` and `src/build` already implement a complete declarative runtime with 64 test files.
- Invocation is `decli <config> <command> [args...]`; the config path is the first positional. `--help`/`--version` before the path belong to the runner, after it to the described CLI. Exit codes are `0` success, `1` handler failure, `2` usage/spec error.
- `decli build` produces a single-file ESM bundle (`platform: node|bun`, `embedSpec: true`). It is a distribution artifact per application, not a package registry.
- Tests must not use the network; `openspec/specs/` is empty, so the existing runtime has no committed capability specs to modify.
- Project docs and source comments are Russian; OpenSpec artifacts for this change are English (user choice).

## Goals / Non-Goals

**Goals:**

- A roadmap that is actionable: ordered stages, MVP cuts, exit criteria, deferred items and follow-up change names.
- Cross-stage invariants captured as normative capabilities (`platform/contracts`, `platform/delivery`).
- Target architecture and repository layout that the existing `src/` can migrate into incrementally.
- Decisions on package format, revision model, protocol envelope, local storage, web stack and security boundaries — enough to plan later changes, not enough to over-constrain implementation.
- A migration path that never breaks `decli <config> <command>`.

**Non-Goals:**

- Implementing registry, client, streaming, workflow or web UI in this change.
- Moving files into `apps/`/`packages/` now.
- Committing to a cryptography library, database product or deployment provider.
- Designing every event payload and every manifest field exhaustively; later changes own their deltas.
- Establishing a security sandbox for untrusted code; the roadmap records it as a requirement, not a solved problem.

## Decisions

### D1. Roadmap as documents plus normative capabilities

The roadmap lives in `docs/roadmap.md` (stage table, MVP cuts, exit criteria, deferred work) and `docs/platform-architecture.md` (component map, target layout). The rules that make the roadmap binding are captured as two capabilities: `platform/contracts` (runtime invariants) and `platform/delivery` (staging and gates). Stage details (commands, formats, payloads) stay out of these specs and belong to the stage that implements them.

Alternatives: a GitHub milestone/project board (rejected — not reviewable in-repo, not diffable); one giant capability spec for the whole platform (rejected — becomes a catch-all that every later change edits, violating "one behavior per requirement"). Consequence: this change's apply output is documentation only, and archiving it seeds two baseline main specs.

### D2. Stage plan with explicit MVP cuts

Stages follow the concept's order. Each stage must be independently useful at its MVP and must not depend on later stages.

| # | Stage | MVP cut | Deferred |
|---|---|---|---|
| 01 | Core Runtime (exists) | Capability specs for config, execution, storages, bundling, delivered by `specify-platform-stages` | i18n, watch mode, `--dry-run` |
| 02 | Registry & Client | Local archive install/list/run/uninstall; one remote registry with publish/search and token auth; digest + Ed25519 signatures | Channels, RBAC groups, OIDC/SSO, package updates, audit UI (stage 03), update channels, S3 backend |
| 03 | Web Interfaces | Client Web UI on `127.0.0.1:7373` with catalog, install/run, generated forms; server catalog, publish view and version visibility | Client UI preloading, config/TypeScript editors, audit views, form designer |
| 04 | Streaming Runtime | JSONL over stdio and HTTP streaming: create/append/seal/commit, dynamic command registry, revision lock | CBOR, YAML stream, reconnection/resume, parallel streams |
| 05 | Workflow Engine | Linear step graph with persisted state and resume | Adaptive branching, distributed workers, retries policies |
| 06 | Adaptive Generation | Server-generated next step from an execution result, AI tool adapter contract | Multi-agent orchestration, model-specific adapters |
| 07 | Extended Distribution | CBOR sequences codec, XML SFC single-file apps, additional transports | Additional formats, advanced policy engines |

Exit criteria per stage live in `docs/roadmap.md`; they must be testable statements (command works, tests pass, earlier interfaces unchanged).

Alternatives: linear backlog without MVP cuts (rejected — invites a big-bang release and unbounded scope).

### D3. Incremental monorepo migration, not a big-bang move

Keep the single package until the first stage-02 implementation change. Then, in one dedicated mechanical change:

1. Create Bun workspaces (`apps/*`, `packages/*`).
2. Move `src/config` → `packages/schema`, `src/runtime` + `src/storage` + `src/build` → `packages/core`, `src/bin/decli.ts` → `apps/client`.
3. Keep the `decli` bin and the public API re-exports (`runCli`, `runProgram`, `loadConfig`, `validateConfig`, `buildBundle`) working from the new locations.
4. Add `packages/protocol`, `packages/package-manager`, `packages/streaming`, `packages/workflow`, `packages/codecs`, `packages/transports` only when the owning stage starts.

Alternatives: restructure now (rejected — churn with no user-visible benefit and a large diff to review); never restructure (rejected — stage 03+ needs separate app/package build targets). Consequence: the mechanical move is its own change with a green test suite before and after, no behaviour deltas.

### D4. CLI surface: reserved platform verbs, existing grammar untouched

`decli <config> <command>` stays valid. Platform commands are a fixed reserved set (`install`, `uninstall`, `run`, `update`, `list`, `search`, `publish`, `login`, `logout`, `registry`, `ui`). The first positional token is interpreted as a platform verb only when it exactly matches the reserved set **and** no file exists at that path; otherwise it is treated as a config path as today. A user with a config literally named `run` invokes it as `decli ./run`.

Alternatives: separate binary (`decli-pkg`) (rejected — two install paths, confusing docs); `--package` flags (rejected — verbose and collision-prone). Consequence: one documented precedence rule and a compatibility test that a config named like a verb still runs via `./name`.

### D5. Package format and manifest

MVP archive is a deterministic `tar.gz` containing `manifest.json` at the root, the normalized spec, handler sources or compiled JS, and declared assets. Manifest fields: `manifestVersion`, `name`, `version`, `revision`, `specVersion`, `decliEngine`, `entry`, `files[]` (path, size, sha256), `signatures[]`, `createdAt`. Content is addressed by `sha256:<hex>`; a package reference is `name@version` and resolves to a manifest digest.

Alternatives: npm tarball semantics (rejected — pulls npm registry conventions and lifecycle scripts that conflict with the execution policy); OCI images (rejected for MVP — heavy tooling for a CLI package); plain zip (rejected — weaker cross-platform determinism story and poorer streaming support). Consequence: Windows path separators, permissions and timestamps must be normalized for reproducible digests.

### D6. Revision and trust model

A revision is immutable and content-addressed. Signing covers the manifest digest with Ed25519; verification happens before install and again before execution when policy requires it. Execution pins exactly one revision for the process lifetime. The roadmap states explicitly that a signature proves origin, not safety; untrusted handler code still needs OS-level isolation, which is deferred and tracked.

Alternatives: mutable "latest" pointers as the execution unit (rejected — breaks the revision-lock invariant); GPG (rejected — heavier key management for no MVP benefit).

### D7. Protocol envelope and codec ordering

All events share one envelope: `seq` (monotonic per stream), `type` (`cli.*`, `command.*`, `script.*`, `dependency.*`, `storage.*`, `workflow.*`, `step.*`, `execution.*`, `stream.*`), `id`, optional `revision`, optional `replyTo`, and a codec-specific payload. JSONL is the first codec (stage 04) because it is inspectable, diffable and testable without extra dependencies. CBOR sequences and YAML streams are stage 07 adapters over the same envelope. Transports are adapters too: stdio and HTTP streaming first, SSE/WebSocket when a UI needs them.

Alternatives: CBOR first (rejected — opaque in tests and docs); protobuf (rejected — schema toolchain cost, poor human debugging). Consequence: the envelope's field names become a compatibility surface; changes require a versioned event schema.

### D8. Local client storage

Client metadata goes to SQLite via `bun:sqlite`; package contents go to a content-addressed file store under the app data directory. Install, update and uninstall are transactional: metadata commit after content is written, garbage collection only for unreferenced blobs. This reuses the existing storage base rules (`app`, `cwd`, `config`, `temp`).

Alternatives: JSON index files (rejected — concurrent updates and crash recovery are fragile); one directory per package with no index (rejected — listing and integrity checks become slow). Consequence: `bun:sqlite` becomes a runtime dependency of the client, not of `packages/core`.

### D9. Web stack and local UI boundary

Server Web UI and Client Web UI are separate React/Vite apps sharing `packages/ui-kit` and `packages/ui-forms`; the server uses Hono, the client serves only on loopback. The client UI gets its data from a local API bound to `127.0.0.1:7373`, with Origin/CSRF checks and a per-session token, and never exposes the terminal execution path to non-loopback interfaces.

Alternatives: one app with mode switching (rejected — different trust boundaries and deployment targets); Electron/Tauri shell (rejected — out of scope for the browser-first MVP).

### D10. Follow-up changes and capability boundaries

Each row is a separate OpenSpec change; names are proposals, not commitments.

| Stage | Change | Capabilities |
|---|---|---|
| 01 | `specify-platform-stages` | `cli/config`, `cli/execution`, `cli/storages`, `cli/bundling` |
| 02 | `add-package-manifest` | `distribution/package-format` |
| 02 | `add-local-package-client` | `distribution/install`, `distribution/cache` |
| 02 | `add-registry-service` | `registry/catalog`, `registry/publishing`, `registry/auth` |
| 03 | `add-client-web-ui` | `web/client-ui`, `web/forms` |
| 03 | `add-server-web-ui` | `web/server-ui`, `web/package-admin` |
| 04 | `add-streaming-protocol` | `streaming/events`, `streaming/assembler`, `streaming/revisions` |
| 05 | `add-workflow-engine` | `workflow/steps`, `workflow/state` |
| 06 | `add-adaptive-generation` | `generation/next-step`, `generation/ai-adapter` |
| 07 | `add-extended-codecs` | `streaming/cbor`, `streaming/yaml`, `streaming/events`, `distribution/xml-sfc`, `cli/config` |

The stage-01 baseline specs are delivered by `specify-platform-stages`; a separate backfill change is no longer required. Stage-02 changes must extend those specs instead of redefining existing grammar.

## Risks / Trade-offs

- **Scope explosion** → every stage has an MVP cut and exit criteria; anything not in the MVP is explicitly deferred in the roadmap.
- **The roadmap becomes stale** → roadmap edits go through OpenSpec changes (`platform/delivery`), and stage changes must update the deferred list when they ship.
- **CLI verb/path collision** → documented precedence rule plus a regression test with a config named like a verb.
- **Migration churn breaks imports** → mechanical workspace move is isolated, re-exports preserve the public API, tests run before and after.
- **Signing mistaken for sandboxing** → roadmap and specs state that signatures prove origin only; OS isolation stays an explicit open item.
- **Protocol becomes a de facto standard before it is stable** → JSONL envelope is versioned (`specVersion`/event schema version) and CBOR waits until stage 07.
- **Bun-only bias** → `packages/core` keeps Node-compatible bundled output; client-only packages may use `bun:sqlite`, documented as such.
- **Windows packaging differences** → tar entry normalization, path separators and CRLF handling are acceptance criteria for `add-package-manifest`.
- **Registry without RBAC in MVP** → token auth and a single owner role first; RBAC groups are deferred and recorded.

## Migration Plan

1. Land this change: documents only, no code movement. Rollback = revert the docs commit.
2. Stage-01 baseline specs are delivered by `specify-platform-stages` so later deltas have a baseline.
3. Implement stage 02 in three changes: manifest, local client, registry. The manifest change is format-only; the client change adds `decli install|run|list|uninstall`; the registry change adds `publish|search|login`.
4. Perform the workspace migration as its own mechanical change after stage-02 behaviour is specified but before registry service code grows.
5. Later stages add packages without editing earlier capability specs except through deltas.

## Resolved questions

- Registry auth provider for stage 02: OIDC vs static API tokens — **resolved in `specify-platform-stages`**: static API tokens behind a pluggable provider interface (ADR-0008); OIDC can be added later without client changes.
- Registry persistence for MVP: SQLite vs PostgreSQL — **resolved in `specify-platform-stages`**: PostgreSQL from stage 02 (ADR-0009).
- Whether the Client Web UI ships inside the client binary or as a separate download — **resolved in `specify-platform-stages`**: separate versioned static bundle, downloaded on demand and cached (ADR-0010).
- Exact event schema versioning strategy — **resolved in `specify-platform-stages`**: `stream.hello` handshake with SemVer protocol version and capabilities (ADR-0011).
