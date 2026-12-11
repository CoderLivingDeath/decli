# Proposal

## Why

Stage 03 ships only the server web interface. The client has a registry, a local store and a run command, but no browser entry point: the README states that the Client Web UI and `decli ui` are not implemented, and the stage-03 exit criteria list them as open. The behaviour is already specified in `web/client-ui` and `web/forms`, but the local API, session protection, execution boundary and UI build delivery are not planned anywhere yet. This change produces that plan before any code exists.

## What Changes

- Add `decli ui`: serve a separate, versioned Client Web UI on `127.0.0.1:7373`, refusing any non-loopback host.
- Add a versioned local API under `/api/v1` on the same origin: application catalogue, installed versions, command descriptors, install and run.
- Protect the API with a per-launch session token plus Host and Origin checks; never enable CORS.
- Acquire the UI build from a configured distribution source, verify its file digests and API compatibility, cache it under `DECLI_HOME`, and serve it offline after the first download.
- Generate forms from the normalized CLI specification through shared descriptors, and map submitted values to the same argument vector the CLI accepts.
- Reject unsupported or incompatible builds and unrepresentable commands with an explicit message instead of a partial interface.

Deferred beyond this change: preloading the UI during `decli install` (deferred in the roadmap to after the stage-03 MVP), the configuration and TypeScript editor, audit screens, a form designer, streamed command output (stage 04) and SSE/WebSocket transports (stage 07). The UI build publication pipeline is limited to a configurable source URL; hosting and signing of published builds stay outside this change.

**BREAKING**: none. `decli ui` is a new reserved verb; existing config paths, the CLI grammar, exit codes and all stage-02 commands keep their behaviour.

## Impact on stage 02

- No registry, packaging, publishing or install behaviour changes; the registry HTTP API and its deployment stay untouched.
- The local API reuses the existing client store, registry client and `decli run` execution path, so install and run semantics remain those shipped by stage 02.
- Stage-02 exit criteria and existing tests are unaffected; the only shared code change is dispatching the new `ui` verb in `apps/client`.
- The UI distribution source is independent of `DECLI_REGISTRY`; a registry outage does not prevent a cached UI from starting.

**Stage 03 criteria are not changed by this change.** Ticking them and updating the roadmap status happens after implementation, in a separate step, without editing their text.

## Capabilities

### New Capabilities

None. The change implements the existing `web/client-ui` and `web/forms` specifications and adds requirements to them where implementation needs a testable contract.

### Modified Capabilities

- `web/client-ui`: local API versioning, run result contract, session token lifecycle, UI build cache atomicity.
- `web/forms`: submission-to-argv mapping, command availability in the form view.

## Impact

- `apps/client/src/`: `ui` verb, local API server, session and request guard, run manager, UI build cache and static serving.
- `apps/client-web/`: React/Vite UI sources built into the downloadable static bundle.
- `packages/sdk/`, `packages/ui-kit/`, `packages/ui-forms/`: command descriptors and form components shared with future interfaces.
- `tests/`: loopback binding, Origin/Host rejection, token checks, cache corruption/offline, run parity and form mapping.
- `README.md`, `docs/commands.md`: remove the "not implemented" limitation and document `decli ui` after the code lands.
- No database, registry or deployment changes.
