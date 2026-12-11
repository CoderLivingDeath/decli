# Proposal

## Why

Stage 03 delivered the web interfaces, and stage 04 is next in the roadmap. The behaviour is already specified in `streaming/events`, `streaming/assembler` and `streaming/revisions`, and ADR-0003 fixes the event envelope while ADR-0011 fixes the handshake and SemVer rules. What is missing is a reviewable plan for the stage: the transport bindings, the concrete assembly event catalogue, the dependency graph, revision digest and signature handling, stable error codes and the tests that prove the seven stage-04 exit criteria. This change produces that plan before any code exists.

## What Changes

- Add a transport-neutral JSONL streaming runtime: one decoder and assembler shared by a stdio binding and an HTTP streaming binding.
- Bind stdio as an event-in/result-out process stream and HTTP as `POST /v1/streams` in one-way mode, with identical decoded events and identical assembly outcomes on both transports.
- Implement the `stream.hello` handshake: accept compatible major and any minor version, reject a different major before assembly, negotiate capabilities and reject unannounced event types.
- Define the stage-04 assembly event catalogue: `cli.create`, `command.create`, `script.create/append/seal`, `dependency.declare`, `command.bind`, `command.commit`, plus the result events `stream.ready`, `command.committed`, `stream.warning`, `stream.error` and `stream.summary`.
- Maintain a dynamic registry: a command becomes callable and visible in help immediately after `command.commit`, before later events are consumed, and is never callable before commit or while its script is unsealed.
- Assemble a dependency graph: dependants commit only after their dependencies, cycles and unresolved dependencies at end of stream are rejected, and a failed dependency cannot produce a callable command.
- Create immutable content-addressed revisions: canonical SHA-256 digest over the specification, sealed scripts and metadata, optional Ed25519 signature under a configurable policy, and verification before every execution.
- Pin each run to the revision resolved at start, so a revision committed during execution never changes the running process.
- Report every rejection as a `stream.error` with a stable code, map it to exit code `2` and keep exit code `1` for host or handler failures.

**MVP:** JSONL, stdio and HTTP streaming, incremental assembly of committed commands, sealed scripts, dependency ordering, revision digest and signature verification, execution pinning.

**Deferred:** connection recovery and resume, parallel streams on one host, migration between major protocol versions (including a period of dual support), CBOR sequences and YAML streams, SSE and WebSocket transports, workflow and execution events, and invoking commands over the wire (in the MVP the host invokes committed commands in-process). The first four are already tracked in the roadmap for stages 04–07.

**BREAKING:** none. No CLI verb, config field or exit-code meaning changes; the streaming runtime is an additional library entry point, and `decli <config> <command>` keeps its grammar and behaviour.

## Capabilities

### New Capabilities

None. The change implements the existing `streaming/events`, `streaming/assembler` and `streaming/revisions` specifications and adds requirements where the implementation needs a testable contract.

### Modified Capabilities

- `streaming/events`: concrete transport bindings and stream modes, handshake negotiation record, stage-04 event catalogue, stable error reporting.
- `streaming/assembler`: transactional event application, incremental registry visibility, dependency graph resolution, script materialization and execution eligibility.
- `streaming/revisions`: canonical digest computation, revision identity and resolution, signature policy, execution pinning and re-verification.

## Impact

- `packages/core/src/streaming/`: JSONL codec, envelope validation, handshake and sequence checks, transport adapters, assembler, dependency graph, revision registry and digest/signature verification.
- `packages/core/src/index.ts`: public exports for the streaming entry points and types; the existing API is unchanged.
- `tests/fixtures/streaming/` and `tests/streaming/`: JSONL fixtures and transport-equivalence, assembly, revision and pinning tests; no network and no database.
- `docs/architecture.md` and `docs/commands.md`: describe the streaming library entry point and its transport bindings after implementation; no CLI command is documented because none is added.
- No registry, deployment, package-format or client-store changes. No dependency is added: JSONL uses `JSON`, digests use the built-in SHA-256 implementation, signatures reuse the Ed25519 primitives already shipped in stage 02.

**Out of scope:** CBOR, YAML, SSE, WebSocket, sandboxing and any code in this change. No stage-05, stage-06 or stage-07 behaviour is required; the dependency graph works over committed commands only and knows nothing about workflow steps or adaptive generation.
