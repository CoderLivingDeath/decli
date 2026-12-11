# Proposal

## Why

Stage 04 defines one event envelope and validates every stream through the same assembler, but only JSONL and stdio/HTTP are implemented. Stage 06 is being implemented now, and stage 07 is next in the roadmap: CBOR sequences, a YAML stream, the XML single-file application format and two more transports. The normative specifications for those capabilities already exist, yet they leave the implementation-critical details open: the exact CBOR type profile and framing bytes, the safe YAML subset, the XML grammar and script reference syntax, how SSE and WebSocket carry the same one-way session, and how parity is proven offline. This change turns the roadmap entry into a reviewable plan before any code.

## What Changes

- Add a CBOR sequence codec alongside JSONL: one CBOR data item per event, concatenated without an outer array or length prefix, definite lengths, a restricted type profile, and an incremental decoder that reports the item index and byte offset of a failure and applies nothing after it.
- Add a YAML stream codec: one YAML document per event separated by `---`, YAML 1.2 core schema with JSON-compatible values only, and a safe parser that rejects custom tags, anchors, aliases, merge keys and duplicate mapping keys without constructing application objects.
- Add the XML single-file application format: `.decli.xml` files with a `<decli>` root, exactly one `<config lang="json|toml|yaml">` and zero or more `<script lang="ts|js" id="...">` elements whose bodies are CDATA; scripts are collected into sealed modules referenced from the configuration as `script:<id>#<export>`.
- Add SSE and WebSocket bindings for the same one-way session the stdio and HTTP bindings already use: SSE as a `text/event-stream` response where each result event is one record, and WebSocket as one text frame per event with a stage-04 subprotocol, binary frames rejected and no resume.
- Define codec selection and capability names so a producer and consumer agree before decoding: `application/cbor-seq` with capability `codec.cbor`, `application/yaml` with capability `codec.yaml`, JSONL remains the default.
- Add a parity matrix: one fixture stream encoded as JSONL, CBOR and YAML must decode to equal event objects and produce the same assembler outcome, and one fixture stream delivered over stdio, HTTP, SSE and WebSocket must produce the same commands and revisions.
- Add stable error codes, size limits and exit-code mappings for every new codec, transport and the XML loader, so failures are testable and do not change the `0/1/2` meanings.

**MVP:** CBOR sequence encode/decode, safe YAML document encode/decode, XML SFC parsing, script collection and sealing, SSE response binding, WebSocket binding, codec and transport parity tests, all offline.

**Deferred:** additional configuration formats beyond `json`, `toml` and `yaml` in the XML config body (and any new standalone config format), extended execution policies (allow/deny lists, resource limits, network rules), SSE reconnection and WebSocket resume, multiplexed or parallel streams, CBOR compression and canonical/deterministic CBOR beyond the emitted profile, YAML anchors and aliases, XML schemas, DTDs and namespaces, a second protocol major version, and the untrusted-code sandbox, which stays a separate `add-execution-sandbox` task after stage 07.

**BREAKING:** none. JSONL stays the default codec, stdio and HTTP keep their stage-04 behaviour, the event envelope is unchanged, unsupported extensions including plain `.xml` are still rejected, the `decli <config> <command>` grammar and the `0/1/2` exit codes are unchanged.

## Capabilities

### New Capabilities

None. The change implements the existing `streaming/cbor`, `streaming/yaml` and `distribution/xml-sfc` specifications and adds the requirements an implementation needs to be testable.

### Modified Capabilities

- `streaming/cbor`: deterministic item profile, accepted data model, incremental decoding limits, error reporting and codec selection.
- `streaming/yaml`: safe YAML profile, document framing bytes, document limits and error reporting, codec selection.
- `streaming/events`: SSE and WebSocket bindings for the same one-way session, with framing, rejection rules and no resume.
- `distribution/xml-sfc`: XML grammar, script reference syntax, script sealing, document limits and XML safety, base-directory and include rules.

## Impact

- `packages/codecs/`: CBOR and YAML codecs behind the existing codec shape; JSONL unchanged.
- `packages/transports/`: SSE response binding and WebSocket binding next to `stdio` and `http`; no change to the stage-04 HTTP contract.
- `packages/schema/`: `.decli.xml` routing and an XML SFC loader that produces the same normalized configuration and sealed script modules as separate files; the format table for standalone configs is unchanged.
- `tests/fixtures/codecs/` and `tests/fixtures/xml-sfc/`: one shared event fixture per codec, an XML/separate-file pair, and malformed inputs; codec tests use byte buffers only.
- `docs/commands.md` and the streaming and configuration docs: codec selection, content types, capabilities, XML SFC grammar and the offline guarantee.
- Root `package.json`: no new dependency. CBOR framing and the XML subset parser are implemented in-repo; YAML reuses the already installed `yaml` parser with a restricted schema.

**Out of scope:** any code in this change, additional configuration formats, execution policies, sandboxing or isolation of untrusted handlers, SSE reconnection and WebSocket resume, parallel streams, compression, XML namespaces, DTDs and schemas, provider- or model-specific generation, and changes to the registry, package format, workflow engine or the stage-04 event envelope.
