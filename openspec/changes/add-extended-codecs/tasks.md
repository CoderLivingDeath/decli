# Tasks

## 1. Codec foundation and CBOR

- [ ] 1.1 Define the shared codec boundary in `packages/codecs`: `encode(event) => Uint8Array`, incremental `decode(chunks) => events`, a stable codec error type with `code` and position, and explicit `codec: "jsonl" | "cbor" | "yaml"` selection defaulting to `jsonl`; keep the JSONL exports and behaviour unchanged.
- [x] 1.2 Implement the CBOR encoder: one definite-length item per event, shortest-form integers and lengths, UTF-8 text map keys, finite binary64 only for non-integers, insertion order preserved; reject values outside the accepted JSON data model.
- [x] 1.3 Implement the incremental CBOR decoder: read one item at a time with no outer array or length prefix, accept the JSON data model, reject tags, indefinite lengths, byte strings, bignums, other simple values, non-finite numbers and non-string map keys, cap an item at 1 MiB, fail terminally with `codec_malformed_item`, `codec_truncated_item`, `codec_unsupported_item` or `codec_item_too_long` and report the 1-based item index plus byte offset.
- [ ] 1.4 Declare `codec.cbor` in the handshake capability set and select CBOR from `application/cbor-seq`; verify an unannounced CBOR stream is rejected before decoding and a JSONL stream is unaffected.

## 2. YAML stream

- [x] 2.1 Implement the YAML encoder: one document per event, `---\n` before each document, no `...`, JSON-compatible scalars quoted where the plain form could change type.
- [x] 2.2 Implement the YAML decoder with the existing `yaml` dependency and the core schema: require a mapping per document, ignore empty documents, reject custom tags, anchors, aliases, merge keys, duplicate keys and non-JSON constructs (timestamp, binary, set, ordered map, complex key) without constructing application objects, and report the 1-based document index.
- [x] 2.3 Cap one document at 1 MiB and stop the stream on the first failure with `codec_malformed_document`, `codec_unsupported_construct`, `codec_duplicate_key` or `codec_document_too_long`; apply no later document.
- [ ] 2.4 Declare `codec.yaml` and select it from `application/yaml`; verify a stream with a mix of valid events and a rejected document applies only the events before the failure.

## 3. XML single-file application

- [ ] 3.1 Route `.decli.xml` to a dedicated XML SFC loader before the standalone config extension table; keep plain `.xml` and every other unsupported extension a specification error with exit `2`.
- [ ] 3.2 Implement the strict XML subset parser: optional XML declaration, comments and whitespace; exactly one `<decli>` root with no attributes; exactly one `<config lang="json|toml|yaml">` followed by zero or more `<script id="..." lang="ts|js">`; one CDATA body per element; no namespaces, DOCTYPE, ENTITY, external references or extra processing instructions; reject non-whitespace text outside CDATA, nested elements, empty bodies, duplicated or missing config with `xml_parse_error`, `xml_structure_error` or `xml_unsupported_construct` including line and column.
- [ ] 3.3 Parse the config body with the declared syntax, expand `$include` relative to the XML file's directory, validate it with the same strict schema, and keep `type: "path"` and storage base rules unchanged.
- [ ] 3.4 Implement `script:<id>#<export>` references: kebab-case unique `id`, identifier `export`, virtual module per script typed by `lang`, all scripts parsed and registered before references resolve, missing id or export a `2` error, import resolution relative to the XML file, and a sealed read-only module registry that no handler can replace.
- [ ] 3.5 Enforce 8 MiB per document and 1 MiB per CDATA body; parse and validate the whole document before producing a specification; reject truncated files, unclosed tags and unterminated CDATA with exit `2` and no registered command or executed handler.
- [ ] 3.6 Prove equivalence: the XML fixture and the separate-file pair produce the same normalized specification and sealed exports, and run with the same help output, binding and exit codes.

## 4. SSE and WebSocket bindings

- [x] 4.1 Add the SSE response binding to `POST /v1/streams` for `accept: text/event-stream`: one `event: decli` record per result event with one JSON `data:` line and a blank line, no `id:`/`retry:`, `content-type: text/event-stream; charset=utf-8`, `cache-control: no-store`, `stream.ready` first, `stream.summary` last, then close; reject an unacceptable `accept` with `406` and an unsupported body codec with `415`.
- [x] 4.2 Add the WebSocket binding at `GET /v1/streams/ws` with subprotocol `decli.stream.v1`: one text frame per producer event, one text frame per result event, close `1000` after `stream.summary`, HTTP `400` for a missing or wrong subprotocol before upgrade, and one session per connection with no resume.
- [x] 4.3 Reject a binary frame with `stream.error` `codec_unsupported_construct`, `stream.summary` and close `1003`; reject a malformed or oversized frame with the codec error, `stream.summary` and close `1002`; apply no event after the failure.
- [x] 4.4 Reuse the stage-04 assembler, result catalogue and `stream.summary` ordering without changing the envelope, NDJSON HTTP contract or stdio behaviour.

## 5. Parity, errors, documentation and validation

- [x] 5.1 Add one shared event fixture (handshake, CLI and command creation, script chunks, seal, bind, commit, summary) and assert JSONL, CBOR and YAML decode to deeply equal events with one event per item or document.
- [x] 5.2 Assert validation parity: an injected sequence gap, duplicate event id and unknown event type fail with the same assembler code and applied-event count for all three codecs.
- [x] 5.3 Deliver one fixture over stdio, HTTP, SSE and WebSocket and assert identical committed commands, revision digests and terminal summary.
- [ ] 5.4 Add malformed-input fixtures for every codec, XML loader and transport rejection path listed in the design error table, and assert the stable code, position, exit code or HTTP status.
- [x] 5.5 Keep codec tests offline: they consume byte buffers and open no socket; only transport tests may bind an in-process loopback server on `127.0.0.1`.
- [ ] 5.6 Document codec selection, content types, capabilities, CBOR and YAML profiles, the XML grammar and `script:<id>#<export>` references, SSE and WebSocket framing, limits and the offline guarantee; keep `docs/commands.md` current.
- [ ] 5.7 Run `bun x tsc --noEmit`, `bun test tests` and `openspec validate --all --strict`; verify the stage-04 and stage-05 regression tests still pass and the JSONL default is unchanged.
- [ ] 5.8 Scope guard: add no new dependency, no additional configuration format, no execution policy and no sandbox; untrusted-code isolation stays in the separate `add-execution-sandbox` task, and no code outside the listed packages, tests and docs changes.

## Criterion coverage

| Stage-07 criterion | Tasks |
|---|---|
| 1. JSONL, CBOR and YAML give identical events after decoding | 1.1, 1.2, 1.3, 2.1, 2.2, 5.1, 5.2 |
| 2. An XML SFC application runs without separate configuration and script files | 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 5.4 |
| 3. SSE and WebSocket carry the same stream as stdio and HTTP streaming | 4.1, 4.2, 4.3, 4.4, 5.3 |
| 4. Codec tests require no network | 1.3, 2.2, 5.1, 5.2, 5.5 |

## Follow-up

- Additional configuration formats and extended execution policies stay deferred after the stage-07 MVP; the roadmap §07 records them.
- The untrusted-code sandbox remains the separate `add-execution-sandbox` change after stage 07 and is not a dependency of this change.
- Update the stage-07 status and tick its criteria in a separate step only when they are genuinely met, without changing their text.
