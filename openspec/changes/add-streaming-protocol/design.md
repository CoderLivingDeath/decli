# Design

## Context

See `proposal.md` — Why.

- `openspec/specs/streaming/events/spec.md`, `assembler/spec.md` and `revisions/spec.md` define the external behaviour; this design fills the gaps the specs leave open.
- ADR-0003 fixes the envelope (`seq`, `type`, `id`, optional `revision`, `replyTo`, `payload`) and orders JSONL first, CBOR and YAML later.
- ADR-0011 fixes `stream.hello`, SemVer handshake, capability negotiation and replay protection by `streamId` + `seq` + `id`.
- The runtime already binds typed values and resolves handlers relative to a config directory (`packages/core/src/runtime`). Sealed scripts have to fit that model without introducing a second execution path.
- `platform/contracts` requires transport-independent event semantics and execution only of complete, verified revisions.

## Goals / Non-Goals

**Goals:**

- One decoded event stream and one assembler regardless of transport.
- A small, explicit stage-04 event catalogue with payload fields that tests can assert.
- Commit-time availability, so an early command is usable while later commands are still streaming.
- No executable fragment before seal and commit, and no revision mutation after commit.
- Deterministic digests, so a wrong or tampered revision is rejected before any handler runs.
- One stable error vocabulary shared by stdio and HTTP.

**Non-Goals:**

- Resume, reconnection, parallel streams and major-version migration.
- CBOR, YAML, SSE, WebSocket, XML SFC.
- Invoking commands over the transport; the host invokes the in-process registry.
- Workflow, step, execution and adaptive-generation semantics.
- Persisting streams, revisions or run history; everything is in memory for the lifetime of the session.
- Sandboxing assembled code. A verified revision is trusted for provenance and integrity, not isolated.

## Decisions

### D1. Library entry points, no CLI verb

The streaming runtime lives in `packages/core/src/streaming/` and is exposed from `packages/core/src/index.ts`:

- `runStreamSession(options)` drives a session over caller-supplied input and output streams (stdio binding).
- `handleStreamRequest(request, options)` answers a `Request` with a streaming `Response` for the HTTP binding.

Hosts own process startup and port binding; tests and future stages mount the same handler. No reserved verb is added to `PLATFORM_VERBS`, so the CLI surface in `docs/roadmap.md` §5 is unchanged.

Alternative: add `decli stream` — rejected; the roadmap verb list has no such verb, and stage 04 has no criterion that needs a standalone command.

Alternative: put the runtime in `apps/client` — rejected; the assembler is platform behaviour, not client UI behaviour, and should be reusable by a registry-hosted or embedded host.

### D2. Transport bindings and stream modes

Both bindings decode bytes into the same `StreamEvent` objects and hand them to the same assembler; the assembler never sees a transport.

**stdio (duplex process):** stdin carries producer events, stdout carries result events, stderr carries human diagnostics. One session per process. End of stdin is end of stream. The host sets the exit code from the session outcome.

**HTTP (one-way per request):** `POST /v1/streams` accepts `Content-Type: application/x-ndjson; charset=utf-8` and `Accept: application/x-ndjson`. The request body is the producer stream; the response body is the result stream with `Cache-Control: no-store` and no compression. There is exactly one stream per request.

The mode is selected by `X-Decli-Stream-Mode`. `one-way` is the default and the only supported value: the client finishes sending events and the server answers on the response body. `duplex` would allow client→server messages after the handshake; stage 04 has no such messages, so `duplex` is rejected with the pre-stream code `mode_unsupported` before the body is read. When a later stage needs interactive execution over the wire, it adds duplex as a new capability rather than changing one-way semantics.

HTTP pre-stream rejections use the status code and a JSON body: `404` unknown path, `405` wrong method, `415` wrong content type, `400` unsupported mode or missing body. Once the body is accepted, every protocol or assembly failure is reported in-band as `stream.error`, the response still ends with status `200` (or `400` when the body could not be read at all), and the client observes the same error events it would over stdio. Treating protocol rejection as a transport success keeps the two bindings equivalent.

Limits: a JSONL line is capped at 1 MiB (`line_too_long`); a `script.append` chunk is capped at 256 KiB. Both limits are constants, not options.

Alternative: one endpoint per event type or a websocket-like upgrade — rejected; it adds a stateful server and a second contract for no stage-04 benefit.

### D3. Handshake and capabilities

The producer's first event is `stream.hello` with `seq: 1` and payload:

- `streamId` — opaque string, unique per session;
- `protocolVersion` — SemVer, e.g. `1.0.0`;
- `capabilities` — array of strings, each either an exact event type (`execution.progress`) or a namespace wildcard (`execution.*`).

The consumer accepts any `1.x` version and rejects a different major with `protocol_version_mismatch` before applying anything. It records the version and capabilities and answers with `stream.ready` at result sequence `1`, echoing the accepted version and the negotiated capability set.

Accepted event types are the stage-04 catalogue plus the types matched by announced capabilities. An unknown capability is ignored. A type outside the catalogue and the negotiated set is fatal (`unknown_event_type`). Standard namespaces remain reserved: an unannounced `workflow.*`, `step.*` or `execution.*` type is rejected even though the namespace is listed in ADR-0003.

A missing, duplicated or non-first `stream.hello` is fatal (`handshake_missing` or `handshake_duplicate`).

### D4. Stage-04 event catalogue and lifecycle

Producer events (`seq` strictly increasing by one):

| Type | Required payload | State transition |
|---|---|---|
| `cli.create` | `name`, optional `description` | declares the CLI once, before any command |
| `command.create` | `commandId`, `spec` | creates a command in `created` |
| `command.create` (again, same id) | `commandId`, `spec` | new revision definition; only allowed when the previous revision is committed |
| `script.create` | `commandId`, `scriptId`, `language` (`ts` or `js`) | creates a script in `open` |
| `script.append` | `commandId`, `scriptId`, `chunk` | appends UTF-8 text in arrival order while open |
| `script.seal` | `commandId`, `scriptId`, optional `digest` | seals the script; a provided digest is verified |
| `dependency.declare` | `commandId`, `requires` | adds one dependency edge |
| `command.bind` | `commandId`, `handler`, optional `validate` | binds sealed script exports |
| `command.commit` | `commandId`, optional `digest`, optional `signature` | computes the revision, then registers it when dependencies are satisfied |

`spec` is the command entry from the `cli/config` schema with `handler` and `validate` removed; it is validated by the existing schema subset, so args, options and descriptions are not redefined here. `handler` and `validate` are `{scriptId, export}` references to sealed scripts of the same command. `signature` is `{keyId, value}` with a base64url detached Ed25519 signature.

Result events (consumer → producer, own `seq` starting at `1`):

| Type | Payload |
|---|---|
| `stream.ready` | `streamId`, accepted `protocolVersion`, negotiated `capabilities` |
| `command.committed` | `commandId`, `name`, `revision` |
| `stream.warning` | `code`, `message`, optional `replyTo` |
| `stream.error` | `code`, `message`, optional `replyTo`, optional `details` |
| `stream.summary` | `streamId`, `commands`, `revisions`, `pending` |

The lifecycle is `cli.create` → `command.create` → (`script.create` → `script.append*` → `script.seal`) → `command.bind` → `dependency.declare*` → `command.commit`. Commands may interleave: several may be in flight, and a commit registers one while another is still receiving appends. That is what makes the first exit criterion observable. `cli.create` is mandatory exactly once; no command may be created before it. Commands without dependencies may omit `dependency.declare`.

`stream.summary` is always the last event, including after `stream.error`, and lists committed commands with their revision, all revisions, and pending commands with the dependencies they waited for. A successful stream exits `0`; any `stream.error` exits `2`.

### D5. Transactional assembly

Each event is validated against the current state, applied to a copy of the affected entity, and only then published. A rejected event changes nothing and the session stops reading: no command, script fragment, dependency edge or revision from it survives. This prevents a partial append or a half-created command after an error.

Duplicate delivery is detected by `(streamId, seq)` and the event `id`:

- an identical replay of an already applied event produces `stream.warning` with `event_duplicate` and is skipped;
- a different event carrying an applied `id` is fatal (`event_id_conflict`);
- an out-of-order `seq` is fatal (`sequence_gap` or `sequence_duplicate`), reports the expected value and stops the stream.

Scripts are held in memory as ordered chunks. Sealing concatenates them once, hashes the result and freezes the bytes; further appends fail with `script_sealed`. Binding a script that is not sealed fails with `script_unsealed`, sealing twice fails with `script_sealed`, and a `scriptId` reused within a command fails with `duplicate_script`.

Alternative: apply events optimistically and roll back on failure — rejected; an immutable state snapshot per event is simpler and in-memory sessions are small.

### D6. Dependency graph

`dependency.declare` may arrive before the target command exists; the edge is stored and resolved by `commandId`. Duplicate edges are idempotent; different `requires` for an already declared pair conflict (`dependency_conflict`). Self-edges and cycles are fatal (`dependency_cycle`) and are detected when the closing edge arrives or when a commit walks the graph.

A `command.commit` whose dependencies are not yet committed does not fail: the revision is computed and the command enters `pending`. When the last dependency commits, pending dependants commit in declaration order and each emits `command.committed`. A dependency that is itself rejected stops the stream, so no dependant can ever commit; at end of stream, any remaining pending command is fatal (`dependency_unresolved`) and is listed in the summary.

The graph covers committed commands only. It has no notion of workflow steps, retries or parallel execution.

Alternative: reject a commit while a dependency is missing — rejected; the spec says the command remains pending until the dependency commits.

### D7. Revision digest and identity

The revision body is canonical JSON over:

- `commandId` and the full `spec` (canonical key order);
- every sealed script as `{scriptId, language, sha256}` sorted by `scriptId`, where `sha256` is the digest of the concatenated chunk bytes;
- metadata: `{streamId, protocolVersion, commandId, name}`.

Canonical JSON is UTF-8, no insignificant whitespace, object keys sorted by code point, arrays kept in declared order. The digest is `sha256:` plus lowercase hex of the SHA-256 of those bytes, and that string is the revision identifier. No timestamp or random value is covered, so the same input always yields the same revision.

A `command.commit` or `script.seal` may carry a producer-computed `digest`; the consumer compares it with its own and rejects a mismatch with `revision_digest_mismatch` before registering anything. A command may be committed several times; each commit produces a distinct revision, all revisions stay in memory, and the newest committed revision is `latest` for that command.

The digest covers script content by hash, and the script bytes themselves are retained, so verification re-hashes the retained bytes rather than trusting the stored hash.

Alternative: digest a serialized server object with insertion order — rejected; key order would change the digest across writers.

### D8. Signature policy

Signature verification reuses the Ed25519 primitives shipped with stage 02; no new dependency is added. The signature is detached over the ASCII bytes of the digest string, encoded as base64url. The host supplies `signaturePolicy`:

- `ignore` (default) — no signature is required and one that is present is not verified;
- `require` — every commit must carry a signature from a key in `trustedKeys`.

Under `require`, a missing signature is `revision_signature_required`, an unknown `keyId` is `revision_key_unknown` and a bad signature is `revision_signature_invalid`; all three are fatal. The signature policy is part of the host session options, not part of the event stream, so the same stream can be replayed under a different policy.

Alternative: always require a signature — rejected; it would break local development streams and the roadmap does not make signatures mandatory on stage 04.

### D9. Execution binding and pinning

The host invokes commands through the dynamic registry, not over the transport. Before import, the runtime:

1. resolves the revision reference — `latest` by default or an explicit `sha256:...`;
2. re-verifies the digest against the retained specification and sealed scripts;
3. under the `require` policy, re-verifies the signature;
4. materializes the sealed scripts into a private directory under `RunOptions.tempDir` and resolves `handler`/`validate` exports there.

A run snapshots the revision before the handler starts. A commit that arrives during the run does not affect it; the next invocation resolves `latest` again, or the pinned digest when requested. A verification failure refuses execution and leaves the previous revision current, with no partial registration.

Only committed commands are in the registry; an uncommitted or unsealed command is unknown to help and dispatch. The registry is updated on `command.committed` before the next event is read.

Alternative: materialize scripts at seal time — rejected; sealing precedes commit, and materializing uncommitted bytes creates an executable fragment the contracts forbid.

### D10. Error and exit-code model

Every fatal condition produces one `stream.error` with a stable `code`, a human `message`, `replyTo` when an event caused it and optional `details` (`expected`, `eventId`, `line`, `commandId`). The consumer then emits `stream.summary` and stops. Codes:

| Code | Cause |
|---|---|
| `protocol_version_mismatch` | handshake major differs |
| `handshake_missing`, `handshake_duplicate` | first event is not exactly one `stream.hello` |
| `sequence_gap`, `sequence_duplicate` | `seq` is not the next expected value |
| `codec_malformed_line`, `line_too_long` | undecodable JSON or an oversized line |
| `unknown_event_type` | type outside the catalogue and negotiated capabilities |
| `event_id_conflict` | an applied id reused with different content |
| `cli_exists`, `cli_missing` | `cli.create` repeated or a command before `cli.create` |
| `duplicate_command`, `duplicate_script` | identifier reused without a new revision definition |
| `unknown_target` | event references an unknown command or script |
| `script_sealed`, `script_unsealed` | append after seal, or bind of an unsealed script |
| `dependency_conflict`, `dependency_cycle`, `dependency_unresolved` | graph violations |
| `revision_digest_mismatch` | declared digest differs from the computed one |
| `revision_signature_required`, `revision_signature_invalid`, `revision_key_unknown` | policy failures |
| `mode_unsupported` | HTTP stream mode other than one-way |

HTTP pre-stream codes `not_found`, `method_not_allowed`, `unsupported_media_type` and `mode_unsupported` are JSON bodies with the matching status; all other codes travel in-band as `stream.error`.

Exit codes keep their existing meaning: `0` for a stream that assembled every committed command, `2` for any protocol, assembly or verification rejection, `1` only for a host or handler failure (for example an unreadable transport or a throwing handler during invocation). Non-fatal replays are warnings and do not change the exit code.

### D11. Tests and fixtures

Fixtures are JSONL files under `tests/fixtures/streaming/`; tests never use the network or a database. A fixture may carry expected digests computed by a helper at test time instead of hardcoding hex.

- `hello-1.0.jsonl`, `hello-1.4.jsonl`, `hello-2.0.jsonl`, `hello-missing.jsonl`;
- `status-command.jsonl` — one command end to end;
- `two-commands.jsonl` — the first command commits while the second is still streaming;
- `unsealed-script.jsonl` — append without seal, then bind;
- `bad-digest.jsonl` — a commit whose declared digest does not match;
- `unsigned.jsonl`, `signed.jsonl`, `bad-signature.jsonl`;
- `unknown-type.jsonl` and `announced-type.jsonl` — with and without a matching capability;
- `sequence-gap.jsonl`, `replay.jsonl`, `id-conflict.jsonl`;
- `dependency-pending.jsonl`, `dependency-cycle.jsonl`, `dependency-unresolved.jsonl`;
- `revision-pin.jsonl` — commit, start a slow handler, commit a new revision;
- `malformed-line.jsonl`, `line-too-long.jsonl`.

Transport-equivalence tests run each stream through the stdio adapter and through the HTTP handler and compare the ordered decoded events, the `command.committed` events and the final summary.

## Risks / Trade-offs

- **In-memory only** — a crash loses the stream; resume is deferred, so this is expected and documented.
- **One-way HTTP** — no interactive requests over the wire; the host invokes commands in-process. Stage 05 can add duplex as a new capability without breaking one-way clients.
- **HTTP pre-stream vs in-band errors** — protocol failures return status `200` with `stream.error`; clients must inspect the body. Documented in the transport contract and covered by tests.
- **Signature semantics** — a valid signature proves origin and integrity, not safety; sandboxing stays a separate task. Signature support is optional and off by default.
- **Digest stability** — canonical JSON is a compatibility surface; any change needs a new protocol major or an explicitly versioned metadata field.
- **Script materialization** — sealed bytes are written to a temp directory; cleanup follows the existing temp-directory rules, and a failed verification writes nothing.
- **Large streams** — events are held in memory; the 1 MiB line and 256 KiB chunk caps bound one event, not the whole stream. Parallel and long-lived streams are deferred.
- **Pending dependencies at EOF** — treated as a fatal error; a producer that intends to continue later must use a future resume feature, not an open-ended stream.

## Migration Plan

1. Ship the library entry points and the two bindings behind new exports; existing imports and the CLI are untouched.
2. Adopt the protocol in hosts and tests; no stored data, config or package format changes.
3. Rollback is removing the exports; streams and revisions are in-memory and disposable.

## Open Questions

- Whether a later stage exposes a standalone streaming command. Stage 04 needs none, so the CLI surface stays as it is.
- The trusted-key source for `require` (inline options versus a key file) can be decided at implementation time; the digest and signature contract does not change.
