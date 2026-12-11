# Design

## Context

See `proposal.md` — Why.

- `packages/protocol` owns the envelope, handshake, sequence validation and replay protection. Codecs produce event values; they must not add, rename or reinterpret envelope fields (ADR-0003, ADR-0011).
- `packages/codecs` currently exposes `encodeJsonl` and the incremental `JsonlDecoder`; a decoder rejects a line over 1 MiB, fails terminally, and reports a 1-based line number. CBOR and YAML must fit the same shape so the assembler consumes one event stream regardless of codec.
- `packages/transports` currently exposes `StdioTransport`/`runStreamSession` and `handleStreamRequest` for `POST /v1/streams` with NDJSON. A session is one-way: the client finishes sending, the server answers with the result stream, `stream.ready` first and `stream.summary` last.
- `packages/schema` selects a parser from the file extension and rejects everything else. `.decli.xml` is a single-file application, not a new standalone configuration syntax: its `<config>` body is parsed as JSON, TOML or YAML and validated by the same schema.
- `platform/contracts` fixes transport-independent event semantics; `platform/delivery` requires an MVP cut, a deferred list and criterion coverage. The roadmap §07 fixes the four acceptance criteria.

## Goals / Non-Goals

**Goals:**

- One event stream semantically, encoded by three interchangeable codecs.
- Safe defaults: a restricted CBOR profile, a YAML subset with no object construction, and an XML subset with no entities or external references.
- One-way transport reuse: SSE and WebSocket deliver the stage-04 session, not a second protocol.
- Errors that name the failing position and never apply later events.
- Parity proven offline, without a registry, database or remote service.

**Non-Goals:**

- A new event envelope, handshake or validation rule.
- Additional configuration formats, execution policies or a sandbox.
- Reconnection, resume, multiplexing or parallel streams.
- General XML support: namespaces, DTDs, schemas, XInclude, XSLT.
- Full YAML: anchors, aliases, merge keys, timestamps, binary, sets, custom tags.
- Compressed or canonical CBOR interchange with third parties.

## Decisions

### D1. Codec boundary and selection

Each codec provides the same two operations:

```ts
encode(event: StreamEvent): Uint8Array
decode(chunks: AsyncIterable<Uint8Array>): AsyncIterable<StreamEvent>
```

- Encoding returns bytes, not a string, so framing stays explicit.
- Decoding is incremental and yields whole events only. On failure it throws one codec error carrying a stable code and position, and applies nothing after the failure; the caller feeds already-decoded events to the assembler in order, so sequence, duplicate and unknown-type checks behave exactly as with JSONL.
- Selection is explicit and never guessed from content: an `options.codec` value of `"jsonl" | "cbor" | "yaml"` defaults to `"jsonl"`. HTTP selects it from `content-type` for the request body and `accept` for the response; the stdio binding stays JSONL in the MVP, and other embedders select a codec through the session option.
- Codec capabilities are `codec.cbor` and `codec.yaml`. A producer announces the codec in `stream.hello` capabilities when it is not JSONL; a consumer that did not announce it must not receive it. Capability names are part of the compatibility surface, as in ADR-0011.

Alternative: sniff bytes to detect the codec — rejected; ambiguous and turns a framing error into a wrong-codec error.

### D2. CBOR framing and profile

- CBOR follows RFC 8949 sequences: each event is exactly one data item, items are concatenated with no outer array, tag or length prefix, and a decoder reads one item at a time from the byte stream.
- The encoder emits definite-length items only, shortest-form integer and length encodings, UTF-8 text strings for all map keys, and finite IEEE 754 binary64 only when a payload value is not an integer. Map insertion order follows the envelope then payload order; the encoder never sorts keys, because event objects are already canonical after JSON parsing.
- The accepted data model is the JSON data model: `null`, `false`, `true`, integers in the safe range `-(2^53-1)..2^53-1`, finite numbers, UTF-8 strings, arrays and maps with string keys. A tag, indefinite-length item, byte string, bignum, simple value other than the three JSON literals, `NaN`, `Infinity` or non-string map key is rejected as `codec_unsupported_item`.
- Existing envelope fields stay strings and integers: `seq` is a positive integer, `type`, `id`, `revision`, `replyTo` are strings, `payload` is any accepted value.
- Decoder limits mirror JSONL: one item is capped at 1 MiB (`MAX_CBOR_ITEM_BYTES`), the decoder buffers nothing beyond the cap, and a stream that ends mid-item fails as `codec_truncated_item`. A successful EOF with zero bytes yields no events and lets the assembler report the missing handshake, exactly like an empty JSONL stream.
- Errors carry `code`, 1-based `item` index and 0-based `offset` of the item start; a truncated item reports the offset where decoding stopped.

Alternative: accept arbitrary CBOR including tags and indefinite lengths — rejected; every extra type is a parser branch and a parity edge case with no stage-07 user need.

### D3. YAML framing and safe profile

- A stream is a sequence of YAML documents separated by `---`. The encoder writes `---\n` before every document, one mapping per document, and never writes `...`. The decoder accepts both separators, ignores empty documents, and requires every non-empty document to be a mapping.
- The parser uses the already installed `yaml` package with the core schema and no custom tag resolvers. Custom tags, anchors, aliases, merge keys, duplicate mapping keys and any construct outside the JSON data model (timestamp, binary, set, ordered map, complex key) are rejected as `codec_unsupported_construct` or `codec_duplicate_key`. Parsing never constructs application objects.
- Scalars are restricted to JSON-compatible types: strings, booleans, null and finite numbers. A quoted string such as `"01"` stays a string; an unquoted `01` is a number under the core schema only if it is a valid JSON number, otherwise the document is rejected.
- The encoder emits JSON-compatible scalars with explicit quoting where the plain form could change type, so decoding an encoded stream is lossless for the event model.
- Each document is capped at 1 MiB (`MAX_YAML_DOCUMENT_BYTES`) and one document produces exactly one event. A parse or schema failure reports the 1-based document index and stops the stream; later documents are not applied. Empty documents between events are ignored without shifting sequence validation.

Alternative: support anchors and aliases — rejected for the MVP; alias expansion is the classic amplification vector and no event payload needs sharing.

### D4. Parity contract

Parity is defined once and tested three ways:

1. **Codec parity** — one fixture event array (handshake, command creation, script chunks, commit, summary) is encoded as JSONL, CBOR and YAML; decoding each yields deeply equal event objects, field order aside.
2. **Validation parity** — the same fixture with an injected sequence gap, duplicate id and unknown type is decoded through each codec and fed to the same assembler; the outcome, error code and applied-event count match.
3. **Transport parity** — the same fixture is delivered over stdio, HTTP, SSE and WebSocket using the chosen framing; committed commands and revision digests match and all sessions end with `stream.summary`.

The parity test never asserts byte equality between codecs, only decoded equality and assembler outcome.

### D5. XML grammar

An XML SFC is parsed by a strict subset parser, not a general XML library:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<decli>
  <config lang="yaml"><![CDATA[
specVersion: 1
name: hello
commands:
  greet:
    handler: "script:main#greet"
  ]]></config>
  <script id="main" lang="ts"><![CDATA[
export function greet() {
  return "hello";
}
  ]]></script>
</decli>
```

- The document has one optional XML declaration, optional comments and whitespace, and exactly one `<decli>` root. The root accepts no attributes in the MVP; unknown attributes are a structure error.
- The root contains exactly one `<config>` followed by zero or more `<script>`. `<config>` accepts exactly one required attribute, `lang`, with the value `json`, `toml` or `yaml`; `<script>` accepts exactly `id` and `lang`, where `lang` is `ts` or `js`.
- The body of `<config>` and `<script>` is one CDATA section. Character data outside CDATA that is not whitespace is a structure error; an empty body is a structure error; nested elements and child CDATA sections are structure errors; `]]>` inside a body must be split by the author because XML has no escaping for it inside CDATA.
- No namespaces (`xmlns`), DOCTYPE, ENTITY, external references, XInclude or processing instructions other than the XML declaration are accepted. There are no entities to expand and no external fetch.
- Structure is validated in document order: parse errors report line and column, structure errors report the element name and position. Every error is a specification error with exit `2` and no handler runs.

Alternative: accept a general XML library and a schema — rejected; it adds a dependency and a large surface for a five-element grammar.

### D6. XML configuration and script references

- The `<config>` body is parsed with the existing JSON, TOML or YAML parser and validated by the same strict configuration schema. `$include` is allowed in the body and resolves relative to the XML file's directory, like a standalone config in that directory.
- A handler or validator reference to a script uses the string form `script:<id>#<export>`. `id` must match `^[a-z][a-z0-9-]*$` and be unique; `export` must match `^[A-Za-z_$][A-Za-z0-9_$]*$`.
- The loader builds one virtual module per `<script>`, keyed by `id` and typed by `lang`, with its source taken from the CDATA body. All scripts are parsed and registered before the configuration's references are resolved; a reference to an unknown id or export fails with `2` before any handler runs.
- The virtual modules are sealed after registration: the registry is frozen, a script cannot replace another script's id, and handler resolution returns the sealed module export. Script imports resolve relative to the XML file's directory; importing another script by `script:` id is not a TypeScript import.
- A script reference is only valid as a handler or validator string. Inline functions are impossible because JSON, TOML and YAML bodies cannot express them, and a non-string function value is a schema error as today.

Alternative: make `id` the module path — rejected; it invites path traversal and ties the document to the filesystem.

### D7. XML loading pipeline and base directory

The loader runs in this order and stops at the first failure:

1. Read the file as bytes, reject over 8 MiB (`xml_limit_exceeded`).
2. Parse the whole document; reject truncated, unclosed or malformed XML (`xml_parse_error` with line and column).
3. Validate the grammar and construct the config body plus script sources (`xml_structure_error`, `xml_unsupported_construct`).
4. Parse the config body with the declared language, expand includes relative to the XML file, validate the schema.
5. Register and seal script modules; resolve every `script:` reference and check the export exists.
6. Return the same normalized specification and handler map the separate-file path returns, then execute through the existing runtime.

Each CDATA body is capped at 1 MiB; exceeding it is `xml_limit_exceeded` and names the element. The base directory for `type: "path"` values and storages remains the runtime rules (`cwd`), not the XML directory, so an XML application behaves like a config in the same directory.

Alternative: stream-parse and start executing scripts early — rejected; the specification requires a complete document and no execution from a partial parse.

### D8. XML equivalence

An XML application and an equivalent multi-file project must produce the same normalized configuration, the same sealed module exports, the same help text, binding and exit codes. One fixture pair is maintained for this and asserted by deep equality of the normalized spec and by running both.

### D9. SSE binding

- SSE reuses the one-way HTTP endpoint: `POST /v1/streams` with `accept: text/event-stream`. The request body is the producer stream in the selected codec; the response is the result stream encoded as SSE.
- Each result event is one SSE record: `event: decli`, one `data:` line with the JSON-serialized event, and a blank line. No `id:` or `retry:` field is emitted, because reconnection is deferred and transport metadata must not change semantics.
- The response has `content-type: text/event-stream; charset=utf-8` and `cache-control: no-store`. `stream.ready` is the first record; `stream.summary` is the last, after which the server closes the response. A rejection emits the same `stream.error` and `stream.summary` records as NDJSON and still ends the session.
- An `accept` that allows neither SSE nor NDJSON is rejected with `406`; a request body codec that is not supported is `415`. Comments, heartbeats and keep-alive records are not sent in the MVP.
- SSE is server-to-client only, which matches the one-way session: there is no client event after the request body, and no reconnect.

Alternative: a separate `GET` SSE endpoint per stream — rejected; it needs server-side buffering of producer events and a second lifecycle.

### D10. WebSocket binding

- The binding upgrades `GET /v1/streams/ws` and negotiates the subprotocol `decli.stream.v1`. A missing or different subprotocol is rejected with HTTP `400` before the upgrade.
- The client sends one text frame per producer event, using the same envelope and the selected codec's encoding for non-JSONL. The server sends one text frame per result event in JSON and closes with code `1000` after `stream.summary`.
- A binary frame is a protocol error: the server sends `stream.error` with `codec_unsupported_construct`, then `stream.summary`, then closes with `1003`. A frame that fails to decode sends `stream.error` with the codec code, then `stream.summary`, then closes with `1002`. A frame over 1 MiB is rejected the same way as an oversized codec item.
- One connection carries exactly one stage-04 session. There is no second session on the same connection, no reconnect or resume, no multiplexing, and no custom ping/pong beyond the protocol's own control frames.

Alternative: treat each WebSocket message as a JSON array of events — rejected; it changes framing and breaks one-event-per-frame parity.

### D11. Errors, limits and exit codes

| Surface | Code | Exit / status |
|---|---|---|
| CBOR malformed or truncated item | `codec_malformed_item`, `codec_truncated_item` with item and offset | Stream rejected; session exit `2` (stdio) or error event (HTTP) |
| CBOR unsupported type or size | `codec_unsupported_item`, `codec_item_too_long` | Stream rejected |
| YAML parse or structure failure | `codec_malformed_document` with document index | Stream rejected |
| YAML unsafe construct | `codec_unsupported_construct` | Stream rejected |
| YAML duplicate key | `codec_duplicate_key` | Stream rejected |
| YAML document too large | `codec_document_too_long` | Stream rejected |
| XML parse/structure/construct | `xml_parse_error`, `xml_structure_error`, `xml_unsupported_construct` | Config load fails, exit `2` |
| XML size | `xml_limit_exceeded` naming the document or element | Exit `2` |
| XML script conflict or missing export | `xml_script_error` | Exit `2` before any handler |
| Unsupported codec or content type | — | HTTP `415`; CLI usage error `2` |
| Unsupported SSE accept | — | HTTP `406` |
| WebSocket bad subprotocol | — | HTTP `400` before upgrade |
| WebSocket binary or malformed frame | codec code in `stream.error` | Close `1003`/`1002` |

- New stream errors reuse the stage-04 `stream.error` event; no new result event type is introduced.
- Codec errors are values, not thrown strings; the transport maps them to a `stream.error` and ends the session after `stream.summary`.
- Limits are constants exported next to the JSONL limit: `MAX_CBOR_ITEM_BYTES`, `MAX_YAML_DOCUMENT_BYTES`, `MAX_XML_DOCUMENT_BYTES`, `MAX_XML_BODY_BYTES`, each 1 MiB except the XML document at 8 MiB.

### D12. Tests

Tests live in `tests/codecs/` and `tests/transports/` (or next to the packages where the package already keeps unit tests), fixtures in `tests/fixtures/codecs/` and `tests/fixtures/xml-sfc/`; codec tests are pure byte buffers and need no network.

- One shared event fixture array; encode/decode each codec; assert deep equality and one event per item/document.
- Malformed CBOR: truncated item, unsupported tag, indefinite item, non-string map key, item over 1 MiB; assert code, item index and offset, and that no later item is applied.
- Malformed YAML: custom tag, anchor, alias, merge key, duplicate key, timestamp scalar, non-mapping document, document over 1 MiB; assert code and document index.
- Validation parity: gap, duplicate id and unknown type per codec; assert identical assembler error codes and applied counts.
- XML: one valid JSON/TOML/YAML config per fixture; missing/duplicate config; duplicate script id; unknown script reference; missing export; non-CDATA body; unbalanced tags; truncated CDATA; DOCTYPE/ENTITY/namespace; document and body over cap; each asserts exit `2` and no handler call.
- XML equivalence: run the XML fixture and the separate-file pair; assert equal normalized spec, help output, binding and exit codes.
- Transports: in-process `Bun.serve` on `127.0.0.1`; one fixture delivered over HTTP NDJSON, SSE and WebSocket, and over stdio with piped streams; assert the same commands, revision digests and summary; assert `406`, `415`, `400` and WebSocket close codes for rejection cases.
- Scope guard: no test starts more than two streams concurrently, and no codec test opens a socket.

## Risks / Trade-offs

- **CBOR profile excludes legitimate CBOR.** Tags, byte strings and indefinite lengths are rejected. An external CBOR producer that uses them must re-encode; documented as a protocol profile, not general CBOR.
- **YAML rejection is stricter than YAML.** Anchors, aliases and timestamps are common in hand-written YAML. Users get a clear error and must quote or simplify; this is the price of a small safe parser.
- **XML parser is in-repo.** A strict subset parser is small but is still parser code; fuzzing and the malformed fixtures are the mitigation. General XML remains deferred.
- **SSE is response-only.** It cannot carry duplex messages; that matches stage 04 but differs from products that use SSE for client-to-server events. Reconnect is deferred.
- **WebSocket session-per-connection.** No resume means a dropped connection loses the uncommitted tail; committed revisions remain in the client's state.
- **Two codec capabilities multiply the matrix.** Tests cover one fixture across three codecs and four transports; a new envelope field must be added to the shared fixture or parity silently narrows.

## Migration Plan

1. Ship codecs behind explicit selection; JSONL remains the default and no stored stream format changes.
2. Ship `.decli.xml` routing as an additive extension; standalone config extensions are untouched, and plain `.xml` stays unsupported.
3. Ship SSE and WebSocket as additive bindings on the same HTTP runtime; the NDJSON contract is unchanged.
4. Rollback removes the new codecs, bindings and the XML extension; JSONL streams and separate-file projects are unaffected, and no data format is rewritten.

## Open Questions

- Whether the XML config body should later allow any additional syntax (for example TypeScript) and what that does to the "no separate scripts" promise.
- Whether SSE should later carry producer events over a duplex channel, which would require a stateful endpoint and a new mode.
- Whether canonical CBOR (RFC 8949 §4.2) is needed for cross-implementation digesting; not required while codecs are local adapters.
- Whether the XML subset parser should be replaced by a dependency once the grammar grows beyond the five elements.
