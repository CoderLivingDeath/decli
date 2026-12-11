# Proposal

## Why

Stage 05 is implemented: workflows execute linear steps, persist state after every step, resume from the last completed step and stop on failure. Stage 06 is next in the roadmap, and its behaviour is already fixed in `generation/next-step` and `generation/ai-adapter`: the next step may be generated from the previous result, and AI providers plug in through an adapter that cannot execute anything. What is missing is a reviewable plan before code: how an adaptive workflow is declared, what exact request and response cross the adapter boundary, how a generated step is validated and pinned to a revision, how credentials stay out, and how a generator failure leaves completed work intact.

## What Changes

- Add an adaptive workflow document: the stage-05 workflow fields plus a required `generation` block. It uses the same extensions, extension-based loader and `$include` expansion, is validated by a strict schema and requires at least one declared step so the first generation request has a result to reason about.
- After each successful step, while the run has not stopped and the generated-step limit is not reached, the client sends exactly one request to the configured adapter with the workflow identity, declared and generated step history, the latest result and the remaining step budget. No request is sent before the first declared step completes.
- Add the `GenerationAdapter` contract with a single `propose(request)` call that returns `unknown`; the client owns parsing and validation. Ship one generic HTTP adapter and one deterministic in-process test adapter. Provider- and model-specific adapters stay deferred.
- Define the structured response: `decision: "step"` with an id, command, inputs and rationale, or `decision: "stop"`. Free-form prose, unknown fields and unknown protocol versions are invalid.
- Validate every proposal before execution: unique id, resolvable command, declared argument and option names, only completed-step references, and a revision pin against the same snapshot as declared steps. A rejected proposal never executes.
- Execute an accepted step locally through the same step path as a declared step, record its result in the workflow state, and append it to the run report. A stop decision or the generated-step limit completes the run; a failing generated step stops the run.
- Define failure handling: transport errors, malformed responses, invalid proposals and failing generated steps exit `1`, keep every completed step and its result, never roll back, never retry and never guess a step. Invalid documents and invalid generation configuration fail with `2` before any step runs.
- Keep secrets out of generation: the optional token comes from an environment variable, is sent only as an HTTP header, and is never written into the request, state, report or logs. Registry tokens, signing keys, the environment map, absolute paths and unrequested local file contents are never sent. Step output is sent only as the requested result and is capped.
- Add `runAdaptiveWorkflow` in `packages/generation` and dispatch `decli workflow run <file>` to it when the document has a `generation` block. Static workflow documents, their validation, their state and their exit codes are unchanged.

**MVP:** one generated step at a time, a generic HTTP adapter, a deterministic test adapter, strict request/response contracts, proposal validation with revision pinning, failure preservation and a report.

**Deferred:** multi-agent orchestration (after the stage-06 MVP), provider- and model-specific adapters (stage 07, as recorded in the roadmap), adaptive-run resume, parallel or speculative generation, streaming generation over the stage-04 protocol, prompt templates, token and cost budgets, and a generation history UI. Adaptive resume is deferred without a named later stage because the MVP already preserves the completed state and the roadmap does not require resuming generated runs.

**BREAKING:** none. A static workflow document is validated and executed exactly as in stage 05. `generation` only changes documents that currently fail the strict workflow schema as an unknown field. The `decli <config> <command>` grammar, the `workflow` verb and the `0/1/2` exit-code meanings are unchanged.

## Capabilities

### New Capabilities

None. The change implements the existing `generation/next-step` and `generation/ai-adapter` specifications and adds the requirements an implementation needs in order to be testable.

### Modified Capabilities

- `generation/next-step`: adaptive document, generation request and response envelopes, proposal validation order, generated-step identity and revision pinning, stop and limit, failure taxonomy and exit codes.
- `generation/ai-adapter`: adapter interface, request fields and size limits, secret handling, HTTP transport rules, output validation and the replaceable-adapter factory.

## Impact

- `packages/generation/`: adaptive document schema and loader, request and response contracts, adapter factory, HTTP adapter, orchestrator, report and public entry point.
- `packages/workflow/`: export the step validation and execution path so declared and generated steps share one implementation; no change to workflow documents, state format or static behaviour.
- `apps/client/src/platform/`: dispatch `workflow run` to the adaptive driver when the loaded document has a `generation` block; static workflows take the existing path.
- Root `package.json`: a `./generation` workspace export. No new dependency: HTTP uses the built-in `fetch`, JSON schema checks use the existing schema utilities, and digests use `node:crypto`.
- `tests/fixtures/generation/` and `tests/generation/`: adaptive documents in all four formats, invalid documents, scripted stub server and fake adapter; offline, no database.
- `docs/commands.md` and the workflow section of the README: adaptive documents, the `generation` block, the adapter contract and the secret rules.

**Out of scope:** any code in this change, concrete AI models or provider SDKs, multi-agent orchestration, prompt engineering, tool calling, adaptive-run resume, stage-07 codecs and transports, sandboxing of adapters, a shipped production generator service, and changes to the registry, packaging or streaming protocol.