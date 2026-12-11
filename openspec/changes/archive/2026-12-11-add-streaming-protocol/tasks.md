# Tasks

## 1. Envelope, codec and handshake

- [x] 1.1 Implement the JSONL decoder and encoder for the ADR-0003 envelope with blank-line skipping, malformed-line reporting with its line number, and the 1 MiB line cap; verify round-trip equality and `codec_malformed_line`/`line_too_long` against `tests/fixtures/streaming/malformed-line.jsonl` and `line-too-long.jsonl`.
- [x] 1.2 Implement `stream.hello` parsing and SemVer comparison: accept `1.x`, reject another major before any assembly; verify `hello-1.0.jsonl` and `hello-1.4.jsonl` are accepted and `hello-2.0.jsonl` and `hello-missing.jsonl` end with `protocol_version_mismatch`/`handshake_missing` and register no commands (criterion 5).
- [x] 1.3 Implement capability negotiation and the accepted-type set; verify an unknown type in `unknown-type.jsonl` is rejected with `unknown_event_type` and the same type in `announced-type.jsonl`, announced by the handshake, is routed (criterion 6).
- [x] 1.4 Implement sequence and replay checks with `streamId` + `seq` + `id`; verify `sequence-gap.jsonl` is rejected at the gap, `replay.jsonl` emits `event_duplicate` and changes nothing, and `id-conflict.jsonl` is rejected with `event_id_conflict`.

## 2. Transport bindings

- [x] 2.1 Add the stdio binding: JSONL in on stdin, result events on stdout, diagnostics on stderr, one session per process, exit code from the session outcome; verify a full fixture stream over piped stdio exits `0` and a rejected stream exits `2`.
- [x] 2.2 Add `handleStreamRequest` for `POST /v1/streams` with `application/x-ndjson`, one-way mode default, `mode_unsupported` for `duplex`, and the pre-stream `404`/`405`/`415`/`400` JSON bodies; verify each status with an HTTP test.
- [x] 2.3 Verify transport equivalence: run every assembly fixture through stdio and HTTP and compare decoded events, `command.committed` events and the final `stream.summary` (criterion 4).
- [x] 2.4 Emit `stream.ready` as result sequence `1` and `stream.summary` as the last event, including after an error; verify the sequence starts at `1` on both transports and the summary lists commands, revisions and pending entries.

## 3. Assembly and dynamic registry

- [x] 3.1 Implement the event catalogue and the `cli.create` → `command.create` → scripts → `command.bind` → `command.commit` lifecycle with transactional per-event application; verify a rejected event leaves the registry, scripts and revisions unchanged.
- [x] 3.2 Register a command and expose it to help and dispatch immediately on `command.commit`; verify `two-commands.jsonl` allows invoking the first command before the second command's final event is consumed (criterion 1).
- [x] 3.3 Reject unsealed or uncommitted fragments: append after seal fails with `script_sealed`, binding an unsealed script fails with `script_unsealed`, and no unsealed fragment is ever materialized or importable; verify `unsealed-script.jsonl` produces no callable command and no handler runs (criterion 2).
- [x] 3.4 Reject duplicate identifiers without a new revision definition and allow recommitting a committed command as a new revision; verify `duplicate_command` and that the previous revision stays registered.

## 4. Dependency graph

- [x] 4.1 Implement `dependency.declare` and defer a commit until every dependency is committed, committing pending dependants when the last one lands; verify `dependency-pending.jsonl` registers the command only after the dependency.
- [x] 4.2 Reject self-edges, cycles, conflicting duplicate edges and unresolved dependencies at end of stream; verify `dependency-cycle.jsonl` fails with `dependency_cycle` and `dependency-unresolved.jsonl` fails with `dependency_unresolved` and lists the pending command in the summary.
- [x] 4.3 Verify a rejected dependency prevents dependants from committing and no dependant handler is registered; add a fixture where the dependency carries a bad digest.

## 5. Revisions, digest and signature

- [x] 5.1 Implement canonical JSON and the SHA-256 revision digest over the specification, sealed scripts and metadata; verify the same input yields the same `sha256:<hex>` and that changing script bytes or metadata yields a different digest.
- [x] 5.2 Implement commit-time digest comparison for producer-declared digests and re-verification of retained content before execution; verify `bad-digest.jsonl` is rejected with `revision_digest_mismatch` and no handler runs (criterion 3).
- [x] 5.3 Implement revision identity and resolution: `latest` by default, explicit `sha256:...`, all revisions retained and immutable; verify a rejected revision leaves the previous one current and registered.
- [x] 5.4 Implement the Ed25519 signature policy (`ignore` default, `require` with trusted keys) over the digest; verify `signed.jsonl` under `require`, and `unsigned.jsonl`/`bad-signature.jsonl` fail with `revision_signature_required`/`revision_signature_invalid`.

## 6. Execution pinning

- [x] 6.1 Resolve and snapshot the revision at invocation start, verify digest and policy before materializing scripts, and keep the running process on the snapshot; verify `revision-pin.jsonl` finishes on the original revision while a new revision is committed mid-run (criterion 7).
- [x] 6.2 Verify the next invocation resolves the newly committed `latest` revision, and that a verification failure leaves the previous revision callable with no partial registration.

## 7. Errors, tests and documentation

- [x] 7.1 Implement the stable error vocabulary and exit-code mapping (`0` success, `2` protocol/assembly/verification, `1` host/handler); verify one representative test per code in the error table.
- [x] 7.2 Add the `tests/fixtures/streaming/` fixtures listed in design D11 and keep all streaming tests offline and database-free; verify `bun test tests/streaming` passes on a clean checkout.
- [x] 7.3 Export the streaming entry points and types from `packages/core/src/index.ts`; verify the existing public API and `bun x tsc --noEmit` are unaffected.
- [x] 7.4 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`; verify all pass.
- [x] 7.5 Document the library entry points and transport bindings in `docs/architecture.md` and `docs/commands.md`; verify no new CLI verb, config field or dependency is documented or introduced.
- [x] 7.6 Do not edit stage-04 exit criteria or roadmap text in this change; verify the roadmap diff contains no criteria changes and no stage-05–07 behaviour is implemented.

## Criterion coverage

| Stage-04 criterion | Tasks |
|---|---|
| 1. The reference JSONL stream makes a command available before the next command completes | 3.2 |
| 2. `script.append` without `script.seal` never executes | 3.3 |
| 3. A revision with a wrong digest is rejected | 5.2 |
| 4. The same stream over stdio and HTTP yields the same commands and revisions | 2.3 |
| 5. Incompatible major rejected before assembly, compatible minor accepted | 1.2 |
| 6. An unknown event type without an announced capability is rejected | 1.3 |
| 7. A command stays pinned to one revision while it runs | 6.1 |

## Workflow follow-up

- Archive the change after verification.
- Update the stage-04 status and tick its criteria in a separate step once they are genuinely met, without changing their text.
