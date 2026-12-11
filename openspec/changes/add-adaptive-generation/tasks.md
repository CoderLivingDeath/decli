# Tasks

## 1. Adaptive document and plan

- [x] 1.1 Add `packages/generation` with a strict adaptive schema: the stage-05 workflow fields plus a required `generation` block, `adapter: "http"`, required absolute `endpoint` for HTTP, optional `tokenEnv`, `timeoutMs` in `1000..300000` (default `30000`) and `maxSteps` in `1..64` (default `8`); reject unknown fields in the document and in `generation`.
- [x] 1.2 Load adaptive documents with the existing extension-based loader and `$include` expansion, pass the workflow subset through `parseWorkflow`/`prepareWorkflow`, and validate the generation block before the first step; verify a missing `generation` remains a static workflow and a bad block exits `2` with no handler call.
- [x] 1.3 Verify JSON, TOML, YAML and TS forms of one adaptive document yield the same name, declared step and generation settings; verify the canonical digest covers the full adaptive document.

## 2. Generation request and response contracts

- [ ] 2.1 Define `GenerationRequest` with `protocolVersion: 1`, `runId`, normalized `workflow` (name, digest, step id/command/source), `commands` catalogue, `history`, `lastResult`, `remainingSteps` and `limits`; verify the serializer emits exactly those keys.
- [ ] 2.2 Build the request from the pinned plan and recorded results only: omit config paths, static input values, environment, working directory and absolute paths; cap each stream at 16 KiB and the request at 1 MiB, truncating oldest outputs first with `truncated: true`, and never drop ids, exit codes or the last result.
- [ ] 2.3 Define the strict response envelope: `protocolVersion: 1`, `decision: "step"` with id, command, optional args/options/dependsOn and required rationale, or `decision: "stop"` with optional reason; reject unknown fields, unknown versions, prose, claimed status and revision selectors.
- [ ] 2.4 Parse the response with the existing JSON/schema utilities, enforce the 256 KiB body cap and return a typed invalid-response error without executing anything.

## 3. Adapter contract and HTTP adapter

- [ ] 3.1 Export `GenerationAdapter` with one `propose(request, options)` call returning `unknown`, a stable `id`, a frozen request and an optional abort signal; export `createAdapter` and allow an adapter to be injected through `runAdaptiveWorkflow`.
- [x] 3.2 Implement `HttpGenerationAdapter`: `POST` JSON, `accept: application/json`, optional bearer token from `tokenEnv`, HTTPS for non-loopback, plain HTTP only for loopback hosts, `redirect: "error"`, timeout through `AbortSignal.timeout`, one attempt, and errors for non-2xx, non-JSON, oversized, timeout and network failure.
- [ ] 3.3 Add a deterministic in-process test adapter that implements the same interface and produces scripted proposals and stop decisions without network access; verify it can be swapped for the HTTP adapter without changing validation or execution.

## 4. Proposal validation and execution

- [ ] 4.1 Extract the declared-step validator from `packages/workflow` and use it for generated steps so id, command, argument, option, dependency and `${steps.<id>.<field>}` reference rules have one implementation.
- [ ] 4.2 Pin the workflow document and each config file digest at run start; before a generated step, verify the same snapshot and digests, reject a changed revision, and reject a proposal that tries to name a revision or digest.
- [ ] 4.3 Append an accepted step after the last completed step, translate its inputs with the same argv builder, run it locally through `runCli`, capture its result with the existing 1 MiB cap and persist it through the stage-05 atomic state writer.
- [ ] 4.4 Treat a generated step's non-zero exit code as a failed step: stop the run, run no later step, persist the result, set `failedStep` and exit `1`; treat an inner usage error (`2`) as a failed step, matching stage 05.

## 5. Orchestration, stop and failure handling

- [ ] 5.1 Implement the turn loop: declared steps first, then one request after each successful step while no stop is received and `maxSteps` is not reached; a stop completes with `0`; reaching the limit completes with `stopReason: "max-steps"` and no further request.
- [ ] 5.2 Implement the failure taxonomy — adapter unavailable, timeout, non-2xx, oversized/non-JSON, malformed JSON, invalid envelope, rejected proposal and changed revision — with the completed results preserved, status `failed`, no invented `failedStep`, no rollback, no retry and exit `1`.
- [ ] 5.3 Keep exit codes exact: `0` on stop or limit, `1` on a failed step or generation failure after the run started, `2` on an invalid document or generation block before the first step.

## 6. Entry points, report and documents

- [x] 6.1 Export `runAdaptiveWorkflow`, the adapter and contract types, `HttpGenerationAdapter`, `createAdapter`, `GenerationError` and the result types from `packages/generation` and the root package as `decli/generation`; verify `bun x tsc --noEmit` passes and no package imports `@decli/generation`.
- [x] 6.2 Dispatch `decli workflow run <file>` to `runAdaptiveWorkflow` when the loaded document has a `generation` block, keep the static path unchanged, and refuse `decli workflow resume` for an adaptive document with exit `2`.
- [x] 6.3 Emit the report: one line per step with id, `declared`/`generated` source and outcome, a final line with workflow name, run id and status, the stop reason and a secret-free generation error kind on failure.
- [x] 6.4 Document the adaptive document, the `generation` block, the adapter contract, the request/response shapes, the output cap, the token rule and the fact that completed step output is sent to the configured endpoint.

## 7. Tests, validation and scope guardrails

- [x] 7.1 Add `tests/fixtures/generation/` adaptive documents in all four formats plus invalid documents (empty generation, unknown field, empty steps, bad timeout, bad maxSteps, bad tokenEnv, non-absolute endpoint, non-loopback HTTP endpoint) and run every test with a temporary `stateDir`, offline and without a database.
- [x] 7.2 Prove criterion 1 end to end with a local stub server: it returns a next-step proposal built from the previous result, the client validates and executes it, the result is recorded and the run completes on stop.
- [x] 7.3 Prove criterion 2 end to end: a generated step resolves against the same pinned config revision as a declared step; unknown commands and a config changed during the run are rejected before execution.
- [x] 7.4 Prove criterion 3 end to end: after two completed steps, a `500`, a timeout and malformed JSON each leave both results in state, report failure and exit `1` with no rollback.
- [x] 7.5 Prove criterion 4 end to end: the deterministic adapter satisfies the contract, the request contains only documented fields and no token, and swapping the HTTP adapter for the test adapter leaves validation, execution and exit codes unchanged.
- [x] 7.6 Verify the change adds no stage-07 dependency: no CBOR, YAML stream, XML SFC, SSE, WebSocket, provider SDK or new package dependency; generation uses plain JSON over `fetch` and the stage-05 workflow primitives.
- [x] 7.7 Run `bun x tsc --noEmit`, `bun test tests` and `openspec validate --all --strict`; verify all pass and the stage-05 regression tests still pass.

## Criterion coverage

| Stage-06 criterion | Tasks |
|---|---|
| 1. The server forms the next step from the execution result and the client accepts it | 2.1, 2.2, 3.2, 4.3, 5.1, 7.2 |
| 2. A generated step passes the same revision checks as a static step | 4.1, 4.2, 2.4, 7.3 |
| 3. Generator failure does not break already executed steps | 5.2, 5.3, 4.3, 7.4 |
| 4. The adapter contract is covered by a test with a substitute provider | 3.1, 3.3, 7.5 |

## Follow-up

- Keep adaptive-run resume, multi-agent orchestration and provider/model adapters deferred as recorded in the proposal and the roadmap.
- Update the stage-06 status and tick its criteria in a separate step only when they are genuinely met, without changing their text.