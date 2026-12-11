# Design

## Context

See `proposal.md` — Why.

- `openspec/specs/generation/next-step/spec.md` and `ai-adapter/spec.md` define the external behaviour; this design fills the gaps they leave open.
- Stage 05 is implemented in `packages/workflow`. `prepareWorkflow` resolves every declared step against one loaded config snapshot and returns a `WorkflowPlan` with a canonical digest; `runWorkflow` executes steps sequentially through `runCli`, writes state after every step and stops on the first failure.
- `packages/workflow/src/state.ts` already exports the state document, the `<root>/<workflowId>/<runId>.json` path, atomic writes and the `StepResult` shape. Adaptive runs reuse them instead of inventing a second state format.
- `packages/core` exposes `runCli`, which binds a command, runs hooks and validators and never calls `process.exit`. A generated step must go through that same path.
- `platform/contracts` fixes local execution, one specification for every interface and the `0/1/2` exit-code meanings. `platform/delivery` requires the MVP cut, the deferred list and criterion coverage.
- The streaming runtime (`packages/streaming`) defines immutable revisions with digest and signature verification. Stage 06 consumes that concept but does not add a new codec or transport.

## Goals / Non-Goals

**Goals:**

- A small adaptive document that extends a stage-05 workflow without changing static workflows.
- One request per turn with an explicit, documented and size-bounded payload.
- A proposal that cannot execute unless it passes the same structural checks as a declared step.
- A generator that cannot execute, complete or mutate anything.
- Completed steps and their output survive every generator or adapter failure.
- A replaceable adapter with a deterministic offline test provider.

**Non-Goals:**

- Multi-agent orchestration, planning across several generators, or debate between models.
- Provider- and model-specific adapters, prompt templates, tool calling, token or cost budgets.
- Streaming generation, speculative or parallel generation, adaptive-run resume.
- Sandboxing an in-process adapter; stage 07 and the later `add-execution-sandbox` change own isolation.
- A production generator service. Any server implementing the documented contract works; tests use a local stub.
- Changing the stage-05 workflow document, state format, static exit codes or the reserved-verb rule.

## Decisions

### D1. Adaptive workflow document

An adaptive workflow is a standalone data document, not a CLI config. It uses the same extensions and loader rules as a workflow (`.json`, `.toml`, `.yaml`/`.yml`, `.ts`/`.mts`/`.cts`, `.js`/`.mjs`/`.cjs`, `$include` expansion) and a strict schema:

```json
{
  "specVersion": 1,
  "name": "release",
  "config": "./decli.json",
  "steps": [
    { "id": "inspect", "command": "status" }
  ],
  "generation": {
    "adapter": "http",
    "endpoint": "https://generator.example/v1/next-step",
    "tokenEnv": "DECLI_GENERATION_TOKEN",
    "timeoutMs": 30000,
    "maxSteps": 8
  }
}
```

- `specVersion`, `name`, `config` and `steps` keep the stage-05 meaning and validation. `steps` is non-empty because the first generation request needs a completed result.
- `generation` is required for an adaptive document. `adapter` is `"http"` in the MVP. `endpoint` is required for HTTP and must parse as an absolute URL. `tokenEnv` is optional and names an environment variable. `timeoutMs` defaults to `30000` and is limited to `1000..300000`. `maxSteps` defaults to `8`, counts generated steps only and is limited to `1..64`.
- Unknown fields in the document or in `generation` are load errors. An adaptive document without `generation` is a static workflow; a document with `generation` is never silently treated as static.
- The loader passes the workflow subset to `parseWorkflow`/`prepareWorkflow`, so ids, dependencies, commands, input names and references are validated by stage 05 before the first step. The generation block is validated by its own strict schema.
- The canonical digest used for the run covers the full adaptive document, including `generation`, so a changed endpoint or limit is visible in the report and in persisted state.

Alternative: a new top-level document type or a separate file for generation settings — rejected; it splits one run across two files and adds a path-resolution surface for no benefit.

Alternative: put `generation` into the CLI config — rejected; the CLI config describes commands, while generation is a workflow concern and would force a `cli/config` change.

### D2. Turn model

An adaptive run starts like a stage-05 run:

1. Load and validate the adaptive document and the declared plan.
2. Execute declared steps in order. A declared failure stops the run exactly as in stage 05.
3. After each successful declared or generated step, while no stop decision has been received and `maxSteps` is not reached, call the adapter once.
4. Validate the response; a stop completes the run, an accepted step is appended and executed, an invalid response stops the run as a generation failure.
5. When `maxSteps` is reached, the client makes no further request and completes the run with `stopReason: "max-steps"`.

Exactly one request is in flight at a time. There is no parallel, speculative or background generation. A generated step starts only after the previous step result is durable.

Alternative: generate all remaining steps at the start — rejected; generation must use the previous execution result, and a stale plan would bypass the per-step validation point.

### D3. Generation request

The request is a plain JSON object:

```json
{
  "protocolVersion": 1,
  "runId": "0f5c...",
  "workflow": {
    "name": "release",
    "digest": "sha256:...",
    "steps": [
      { "id": "inspect", "command": "status", "source": "declared" }
    ]
  },
  "commands": [
    {
      "path": "check",
      "args": [{ "name": "target", "required": true }],
      "options": [{ "name": "strict", "type": "boolean" }]
    }
  ],
  "history": [
    {
      "id": "inspect",
      "source": "declared",
      "status": "completed",
      "exitCode": 0,
      "stdout": "...",
      "stderr": "",
      "truncated": false,
      "durationMs": 12
    }
  ],
  "lastResult": {
    "id": "inspect",
    "source": "declared",
    "status": "completed",
    "exitCode": 0,
    "stdout": "...",
    "stderr": "",
    "truncated": false,
    "durationMs": 12
  },
  "remainingSteps": 7,
  "limits": { "maxOutputBytes": 16384 }
}
```

- `protocolVersion` is `1`; a response with another version is invalid.
- `workflow` is the normalized specification: name, canonical digest and declared step id/command/source entries. Generated steps appear only in `history`. Config paths, `args`/`options` values of declared steps and absolute paths are deliberately omitted.
- `commands` is the declared command catalogue the generator may target: command paths with argument and option names and types. It is derived from the same loaded config snapshot the client executes against, so a proposal cannot invent a command the client does not have.
- `history` contains every completed step in execution order, each labelled `declared` or `generated`. `lastResult` is the final history entry and is repeated for adapters that only read one field.
- `remainingSteps` is `maxSteps` minus the generated steps already accepted.
- Each `stdout` and `stderr` is capped at 16 KiB; if the whole request would exceed 1 MiB, the client truncates the oldest history outputs first and sets `truncated: true` on the affected entries. Step ids, exit codes and the last result are never dropped. `limits.maxOutputBytes` states the per-stream cap.
- Output is sent only because it is the requested step result. No other local file is read for the request.

Alternative: send the raw workflow document — rejected; it exposes config paths, static input values and fields the adapter does not need.

Alternative: send environment variables or the process working directory — rejected; the adapter contract forbids them.

### D4. Generation response

A valid response is one of two strict shapes:

```json
{
  "protocolVersion": 1,
  "decision": "step",
  "step": {
    "id": "verify-signature",
    "command": "check",
    "args": { "target": "${steps.inspect.stdout}" },
    "options": { "strict": true },
    "rationale": "the build succeeded but the signature was not checked"
  }
}
```

```json
{
  "protocolVersion": 1,
  "decision": "stop",
  "reason": "all required checks passed"
}
```

- `protocolVersion` is required and must be `1`.
- `decision` is required and is `step` or `stop`.
- A step proposal requires a non-empty kebab-case `id`, a `command` path, optional `args` and `options` objects of JSON values, optional `dependsOn` over already completed steps, and a non-empty `rationale` of at most 2000 characters.
- A stop decision may carry an optional `reason` of at most 2000 characters.
- Unknown fields, a missing or non-string `rationale`, a `status` field, an execution instruction, a revision selector or a free-form text body are invalid. The client never executes on an invalid response.
- The response cannot mark a step completed or failed; completion is derived only from the actual local exit code.

Alternative: accept prose and ask a second model to structure it — rejected; it adds a second non-deterministic step and makes validation untestable.

### D5. Adapter boundary

`packages/generation` exports the contract:

```ts
export interface GenerationAdapter {
  readonly id: string;
  propose(
    request: GenerationRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<unknown>;
}
```

- The adapter returns `unknown`; only the client parser may turn it into a proposal. An adapter cannot inject a validated step.
- The adapter receives a frozen request value and an optional abort signal. It receives no `Context`, no config, no state store, no filesystem handle and no execution function.
- `createAdapter(config)` selects `"http"` and returns `HttpGenerationAdapter`. Tests inject a deterministic adapter through `runAdaptiveWorkflow({ adapter })`, and the same interface is used without a network.
- The HTTP adapter sends `POST` with `content-type: application/json`, `accept: application/json`, the request body, and, when `tokenEnv` resolves, `authorization: Bearer <token>`. It sets `redirect: "error"` so the authorization header can never follow a redirect, and uses `AbortSignal.timeout(timeoutMs)`.
- HTTPS is required for a non-loopback endpoint. Plain HTTP is allowed only for `localhost`, `127.0.0.1` and `::1`, so local generators and tests work without weakening remote transport.
- One attempt per request: no retry, no fallback adapter, no circuit breaker in the MVP. A non-2xx status, a non-JSON content type, a body over 256 KiB, a timeout, a network error or a JSON parse error is a generation failure.
- A provider-specific adapter is a later implementation of the same interface; it changes no workflow semantics.

Alternative: pass a client facade to the adapter so it can look up commands — rejected; it would give the adapter execution-adjacent capabilities and break the isolation requirement.

### D6. Secrets

- The generator token is read from the environment variable named by `tokenEnv` at request time. It is never stored in the adaptive document, the request body, the persisted state, the report or logs.
- `tokenEnv` must match `^[A-Z_][A-Z0-9_]*$` and is refused when it names a client credential (`DECLI_TOKEN`, `DECLI_ADMIN_TOKEN`, `DECLI_SIGNING_KEY`, `DECLI_PRIVATE_KEY`). This prevents a workflow from forwarding a registry or signing credential by configuration accident.
- The request never contains the environment map, the process working directory, absolute config paths, registry tokens, signing keys or unrequested local file contents. Only the normalized workflow specification, command catalogue, step history and the latest result are sent.
- Errors and report lines name the adapter id and the endpoint origin, never the authorization header or the raw response body. A server error status is reported by number only.
- Step output is the one intentionally exported local datum. It is capped and marked truncated, but it is not content-redacted in the MVP; the documentation states that a generated run sends the output of completed steps to the configured endpoint. A user who cannot share output must not enable generation for that workflow.

Alternative: redact by pattern — rejected for the MVP; pattern redaction gives false confidence, and an explicit opt-in is clearer.

### D7. Validation pipeline

Before a proposed step is appended, the client runs these checks in order and stops at the first failure:

1. **Transport** — HTTP success, JSON content type, body size, parse.
2. **Envelope** — `protocolVersion: 1`, known `decision`, strict keys, rationale limits.
3. **Stop** — a stop decision completes the run; no step is created.
4. **Identity** — kebab-case `id`, unique across declared and generated steps.
5. **Command** — the command path resolves in the config snapshot pinned at run start; an alias resolves as it does for a declared step.
6. **Inputs** — every `args` and `options` name is declared by that command, every value is a JSON value, and no unknown field is present.
7. **References and dependencies** — `${steps.<id>.<field>}` names a completed step and a known field; `dependsOn` names completed steps only.
8. **Revision pin** — the workflow document and every config file used by the step still match the digests recorded at run start; a mismatch rejects the proposal. A proposal cannot name a revision; it only names a command, and the client resolves it against the pinned snapshot.

Checks 4–7 call the same step validator used for declared steps, extracted from `packages/workflow`; generation does not reimplement argument or reference rules. A proposal that fails any check is rejected before execution and is a generation failure (`1`), not a workflow definition error (`2`), because earlier steps have already run and their state must be preserved.

Alternative: validate only the envelope and let `runCli` fail on bad inputs — rejected; a bad proposal would then run a handler with wrong arguments and could have side effects.

### D8. Execution and revision pinning

- An accepted step is appended after the last completed step and executed through the shared workflow step executor: the same `buildArgv` translation, the same `runCli` call, the same 1 MiB capture and the same `StepResult` shape.
- Execution is local and in-process. The adapter never runs a command; the client runs it under the normal local policy after validation.
- The run pins the loaded config snapshot and a digest per config file at start. The snapshot is used for every generated step; the client re-hashes the files before a generated step and refuses a changed revision. The workflow digest covers the adaptive document, including its generation block.
- If the config comes from an installed package revision, the verification performed when that revision was installed or loaded remains the signature check; a generated step cannot select a different revision, a newer digest or an unsigned replacement.
- A generated step's non-zero exit code is a failed step: the run stops, the third-party handler for any later step is not called, the result is persisted and the process exits `1`. A generated step's own usage error (inner `2`) is still a failed step (`1`), matching stage 05.
- Generated steps may reference results of completed declared or generated steps with `${steps.<id>.exitCode|stdout|stderr}`.

Alternative: execute the proposal by constructing a temporary workflow document — rejected; it would re-run definition validation, mutate files and lose the single pinned snapshot.

### D9. Failure handling and exit codes

| Outcome | Exit | State | Report |
|---|---|---|---|
| Invalid adaptive document or generation configuration | `2` | none written | error names the field or path, no step ran |
| Adapter unavailable, timeout, non-2xx, oversized or non-JSON response | `1` | `failed`, completed steps kept, `failedStep` absent | generation failure with adapter id and endpoint origin |
| Malformed or invalid response schema | `1` | `failed`, completed steps kept | malformed response, no guessed step |
| Proposal rejected by validation or revision pin | `1` | `failed`, completed steps kept | validation error names the check and proposal id when present |
| Generated step exits non-zero | `1` | `failed`, `failedStep` set, result kept | failing step and its result |
| Stop decision | `0` | `completed` | workflow and run id, generated steps |
| Generated-step limit reached | `0` | `completed` | `stopReason: "max-steps"` |

- No completed step is rolled back, re-run or deleted on a generation failure.
- No automatic retry and no second request after a failure; a human starts a new run.
- A generation failure is never converted into a successful completion and never produces an empty proposal.
- The state write on failure uses the stage-05 atomic writer, so the previous complete document remains readable if the write itself fails.
- A declared step failure keeps the stage-05 behaviour: exit `1`, state `failed`, `failedStep` set.

### D10. State, digest and report

- State path and format are stage 05: `<stateRoot>/<workflowId>/<runId>.json`, `stateVersion: 1`, `runId`, `workflowId`, `workflowDigest`, status, timestamps and `StepResult[]`.
- `workflowDigest` is the canonical SHA-256 of the full adaptive document, including `generation`; `workflowId` is its `name`. Generated step records use the existing `StepResult` shape, so the file stays readable by the stage-05 state reader.
- Step source is not persisted in `StepResult`; the report and CLI derive it from the in-memory generated id set. A crash loses only that label, not a step result.
- `runAdaptiveWorkflow` returns `{ runId, workflowId, status, exitCode, steps, generatedStepIds, stopReason?, failedStep?, error? }`. `status` is `completed` or `failed` for a started run and `invalid` for a pre-run failure. `error` carries a stable kind (`adapter-unavailable`, `malformed-response`, `invalid-proposal`, `revision-mismatch`) and a human message without secrets.
- The CLI prints one line per step with its id, `declared`/`generated` source and outcome, then a final line with workflow name, run id and status. On generation failure it prints the failure kind and keeps the completed step lines. Exact formatting is not part of the contract; tests assert the step ids, source, run id and error kind.
- Adaptive runs cannot be resumed: `decli workflow resume` refuses a document with `generation` with exit `2`. The persisted state is for inspection and for a later resume feature, not for silent continuation.

Alternative: a separate state format under a generation directory — rejected; it duplicates the atomic writer and splits one run across two files.

### D11. API and CLI entry points

- `packages/generation/src/index.ts` exports `runAdaptiveWorkflow`, `GenerationAdapter`, `GenerationRequest`, `GenerationResponse`, `HttpGenerationAdapter`, `createAdapter`, `GenerationError` and the report types.
- The package is exported as `decli/generation` from the root `package.json`. It depends on `@decli/workflow`, `@decli/core` and `@decli/schema`; none of them imports it, so there is no cycle.
- `runAdaptiveWorkflow(options)` accepts `workflowPath`, optional `runId`, `stateDir`, `cwd`, `appDir`, `tempDir`, `env` and an optional injected `adapter`. It never calls `process.exit`.
- `decli workflow run <file>` loads the raw document first. A `generation` key dispatches to `runAdaptiveWorkflow`; otherwise the existing `runWorkflow` path is used unchanged. `decli workflow resume <file>` stays static-only and refuses an adaptive document with `2`.
- The reserved `workflow` verb and ADR-0006 file precedence are unchanged; no new verb is added.

### D12. Tests

Tests live in `tests/generation/`, fixtures in `tests/fixtures/generation/`; they are offline and need no database.

- Adaptive documents in JSON, TOML, YAML and TS with the same name, declared step and generation block; assert the same plan and digest.
- Invalid documents: empty `generation`, unknown generation field, empty `steps`, bad `timeoutMs`, bad `maxSteps`, bad `tokenEnv`, non-absolute endpoint, non-loopback HTTP endpoint; all exit `2` with no step invoked.
- Static workflow regression: the same document without `generation` still runs through stage 05 with the same result and state.
- A local `Bun.serve` stub on `127.0.0.1` returns scripted proposals, stop decisions, prose, unknown fields, non-2xx, invalid JSON and delayed responses; tests assert the exact request keys and that no token appears in the body.
- A fake in-process adapter implements `GenerationAdapter` and proves the contract without network: same step sequence, same validation, no execution capability.
- Accepted generated step: a proposal targets a real command, runs through `runCli`, its result appears in state and in the report, and the run completes on stop.
- Invalid proposal: unknown command, duplicate id, unknown argument, forward reference, revision change; each asserts no handler call and exit `1`.
- Generator failure: 500, timeout and malformed JSON after two completed steps; assert state still has both results, status is `failed`, no rollback and exit `1`.
- Generated step failure: the generated command exits non-zero; assert the run stops, later declared-steps do not run, the result is recorded and exit is `1`.
- Stop and limit: stop completes with `stopReason: "stop"`; `maxSteps: 1` completes after one generated step without a second request.
- Secrets: a sentinel token in `tokenEnv` is sent in the HTTP header only and is absent from the request body, state, report and captured logs; a config naming `DECLI_TOKEN` in `tokenEnv` is refused.
- Isolation: running the adaptive fixture twice with different run ids keeps separate state; a generated id colliding with a declared id is rejected.

## Risks / Trade-offs

- **Step output leaves the machine.** Capping and truncation limit size, not sensitivity. Generation is opt-in per workflow and documented; content redaction is deferred.
- **Structural validation is not semantic judgement.** A well-formed but wrong step can run and fail. The client can reject bad structure, not bad intent.
- **No adaptive resume.** A crash during a generated step loses that step; completed steps remain in state. Resume is deferred.
- **No retry.** A transient generator outage pauses the run. A retry policy needs a separate decision about idempotency and is deferred.
- **Revision re-hash cost.** Each generated step re-hashes the config files to detect a mid-run change; configs are small and the check is cheap compared with the command itself.
- **Shared state root.** Adaptive and static runs use the same directory convention. An adaptive document cannot be loaded by the static resume path, so accidental resume is refused; a name collision with a static workflow is only a directory-level coincidence.
- **HTTP trust boundary.** TLS, loopback-only HTTP, redirect refusal and a token-free body limit the exposure. A compromised endpoint still sees step output.
- **Adapter isolation is contractual, not a sandbox.** An in-process adapter written by the user can import anything. The runtime hands it no capabilities; process-level isolation remains the sandbox task.

## Migration Plan

1. Add `packages/generation` behind the new export and dispatch `workflow run` only when `generation` is present. Existing static workflows, state files and exit codes are untouched.
2. Document the adaptive document and adapter contract; no stored data, config or package format changes.
3. Rollback removes the export and the dispatch branch. Adaptive state files are disposable and can stay unread by older clients.

## Open Questions

- Whether adaptive runs should become resumable, and what state marker distinguishes a paused generation from a crashed step.
- Whether output redaction rules or a per-workflow `sendOutput` switch are needed before wider adoption.
- Who ships the production generator service and whether it lives in the registry; neither is required for the MVP.
- Whether generation turns should later be emitted as stage-04 streaming events; that would be a stage-07-compatible extension, not a dependency of this change.