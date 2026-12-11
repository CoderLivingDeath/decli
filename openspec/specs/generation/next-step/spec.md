# generation/next-step Specification

## Purpose

Defines how an adaptive workflow obtains its next step from a server-side generator based on the result of the previous step, without weakening revision checks.

## Requirements

### Requirement: Next-step request
Before the next step of an adaptive workflow runs, the client SHALL send the workflow context and the previous step result to the configured generator. The generator SHALL respond with a step proposal or an explicit decision to stop.

#### Scenario: Proposal returned
- **WHEN** the previous step succeeds and the generator returns a step proposal
- **THEN** the client validates the proposal before executing it

#### Scenario: Stop decision
- **WHEN** the generator decides that no further step is needed
- **THEN** the workflow completes without an extra step

### Requirement: Proposal validation
A generated step SHALL pass the same validation as a declared step, including identifier, dependency and revision checks. An invalid proposal SHALL be rejected and SHALL NOT execute.

#### Scenario: Invalid action
- **WHEN** a proposal references an unknown command
- **THEN** the proposal is rejected and the workflow reports the validation error

#### Scenario: Revision check
- **WHEN** a proposal targets a revision that fails digest or signature verification
- **THEN** the step is not executed

### Requirement: Generator never executes
The generator SHALL only propose steps. It SHALL NOT execute commands, write to the client filesystem or mark steps as completed.

#### Scenario: Generator cannot complete a step
- **WHEN** the generator returns a proposal claiming a step already ran
- **THEN** the client ignores that claim and determines completion from actual results

#### Scenario: Local execution stays local
- **WHEN** a generated step is accepted
- **THEN** it executes on the client machine under the local execution policy

### Requirement: Generation failure
If the generator is unavailable or returns an invalid response, the workflow SHALL stop at the last completed step, SHALL preserve its state and results, and SHALL report the generation failure. Completed steps SHALL NOT be rolled back. The workflow process SHALL exit with code `1`.

#### Scenario: Generator unavailable
- **WHEN** the generator cannot be reached after a successful step
- **THEN** the workflow pauses with the completed step recorded and exits with code `1`

#### Scenario: Malformed response
- **WHEN** the generator response is not a valid proposal or stop decision
- **THEN** the workflow reports the malformed response, does not guess a step and exits with code `1`

### Requirement: Adaptive workflow document

An adaptive workflow SHALL be a standalone JSON, TOML, YAML or TypeScript document that uses the workflow extension rules and `$include` expansion. It SHALL declare `specVersion: 1`, a kebab-case `name`, an optional `config`, a non-empty ordered `steps` array and a required `generation` block, and SHALL be validated by a strict schema before the first step. A document without `generation` SHALL remain static.

#### Scenario: Valid adaptive document
- **WHEN** a document declares one step and a valid `generation` block
- **THEN** the declared plan is validated and the first step becomes runnable

#### Scenario: No declared steps
- **WHEN** an adaptive document declares an empty `steps` array
- **THEN** the document is rejected before the first generation request

#### Scenario: Static workflow stays static
- **WHEN** a workflow document has no `generation` block
- **THEN** it is loaded and executed by the stage-05 path unchanged

### Requirement: Generation configuration

The `generation` block SHALL declare `adapter` and MAY declare `endpoint`, `tokenEnv`, `timeoutMs` and `maxSteps`. `adapter` SHALL be `http` in the MVP. `timeoutMs` SHALL be limited to `1000..300000` and `maxSteps` to `1..64`, defaulting to `30000` and `8`. Unknown fields in the document or in `generation` SHALL be rejected.

#### Scenario: Unknown generation field
- **WHEN** the `generation` block declares a field the schema does not define
- **THEN** the run is rejected with exit `2` before any step executes

#### Scenario: Limit out of range
- **WHEN** `maxSteps` is `0` or `timeoutMs` is negative
- **THEN** the adaptive document is rejected before any step runs

### Requirement: Generation request trigger

After every successful declared or generated step, while no stop decision has been received and the generated-step limit has not been reached, the client SHALL send exactly one request to the configured adapter. It SHALL NOT request before the first declared step completes, after a stop, after the limit, or after a failed step, and SHALL keep at most one request in flight per run.

#### Scenario: Request after the first result
- **WHEN** the first declared step succeeds and the generated-step limit is not reached
- **THEN** one request is sent with that step in `history` and as `lastResult`

#### Scenario: No request after stop
- **WHEN** the adapter returns a stop decision
- **THEN** the client sends no further request for that run

#### Scenario: No request at the limit
- **WHEN** the accepted generated steps reach `maxSteps`
- **THEN** the client sends no further request and completes the run

### Requirement: Generation request contents

The request SHALL carry `protocolVersion: 1`, `runId`, a normalized `workflow` with name, canonical digest and declared step id/command/source entries, a `commands` catalogue of declared command paths with argument and option names and types, the completed step `history`, `lastResult`, `remainingSteps` and the output `limits`.

#### Scenario: Normalized workflow identity
- **WHEN** a request is built
- **THEN** it contains the workflow name, digest and step identities without config paths or static input values

#### Scenario: Completed history
- **WHEN** two steps have completed
- **THEN** both appear in execution order in `history` and the second is `lastResult`

### Requirement: Generation response envelope

A generator response SHALL be one strict JSON object with `protocolVersion: 1` and `decision` equal to `step` or `stop`. Unknown fields, an unknown protocol version, an unknown decision, a `status` field, an execution instruction, a revision selector or free-form text without a structured envelope SHALL be invalid.

#### Scenario: Prose response
- **WHEN** the adapter returns only unstructured text
- **THEN** the client rejects the response as invalid and executes no step

#### Scenario: Claimed completion
- **WHEN** a response contains a field claiming a step is already completed
- **THEN** the unknown field makes the response invalid and completion is still derived from local execution

### Requirement: Step proposal shape

A `step` decision SHALL contain a non-empty kebab-case `id`, a `command` path, optional `args` and `options` objects of JSON values, optional `dependsOn` over completed steps, and a non-empty `rationale` of at most 2000 characters. A `stop` decision MAY contain a `reason` of at most 2000 characters.

#### Scenario: Structured step
- **WHEN** the adapter returns a step decision with an action, inputs and rationale
- **THEN** the client accepts the envelope and proceeds to proposal validation

#### Scenario: Missing rationale
- **WHEN** a step decision has no rationale
- **THEN** the response is invalid and no step executes

### Requirement: Proposal validation order

Before a proposed step is appended or executed, the client SHALL run envelope, id, command, input, reference/dependency and revision-pin checks in that order using the declared-step validator. A proposal that fails any check SHALL NOT execute, SHALL produce no result and SHALL stop the run as a generation failure with exit `1`, not a pre-run definition error (`2`).

#### Scenario: Unknown command
- **WHEN** a proposal names a command that the pinned config does not declare
- **THEN** the proposal is rejected, no handler runs and the run exits with `1`

#### Scenario: Duplicate identifier
- **WHEN** a proposal reuses the id of a declared or previously generated step
- **THEN** the proposal is rejected before execution

#### Scenario: Invalid input name
- **WHEN** a proposal passes an argument or option the resolved command does not declare
- **THEN** the proposal is rejected before execution

### Requirement: Generated step identity and dependencies

An accepted proposal SHALL be appended after the last completed step with a unique id. It MAY depend on or reference only completed steps, and a reference to an unknown, later or non-completed step SHALL be rejected. A generated step SHALL NOT change the id, command or inputs of an earlier step.

#### Scenario: Reference to a completed step
- **WHEN** a generated step uses `${steps.inspect.stdout}` and `inspect` is completed
- **THEN** the value is resolved from the stored result before execution

#### Scenario: Reference to a future step
- **WHEN** a generated step references a step that does not exist or has not completed
- **THEN** the proposal is rejected before execution

### Requirement: Revision pinning

The run SHALL pin the workflow document and every config file used by a step at start. A generated step SHALL resolve against that snapshot and SHALL NOT select a revision, digest or newer config. Before execution, the client SHALL re-check the pinned digest and reject a mismatch.

#### Scenario: Config changed during the run
- **WHEN** a config file changes after the run starts and a generated step targets it
- **THEN** the step is rejected before execution and the run reports a revision mismatch

#### Scenario: Proposal selects a revision
- **WHEN** a proposal contains a revision or digest selector
- **THEN** the unknown field makes the proposal invalid

### Requirement: Signature verification for generated steps

When a config comes from a verified package revision, the verification performed at install or load SHALL remain the signature check. A generated step SHALL NOT bypass it or introduce an unsigned replacement.

#### Scenario: Unsigned replacement refused
- **WHEN** a generated step would resolve to an unsigned config in place of the verified revision
- **THEN** the step is rejected before execution

### Requirement: Stop and generated-step limit

A stop decision SHALL complete the run with exit code `0` and SHALL create no extra step. When the accepted generated steps reach `maxSteps`, the client SHALL complete the run with exit code `0` and a `max-steps` stop reason without sending another request.

#### Scenario: Generator stops
- **WHEN** the adapter decides no further step is needed
- **THEN** the workflow completes without an extra step and exits with `0`

#### Scenario: Limit reached
- **WHEN** `maxSteps` is `1` and the first generated step succeeds
- **THEN** the run completes with `max-steps` and sends no second request

### Requirement: Generation failure taxonomy

A generation failure SHALL be adapter unavailability, timeout, non-2xx, oversized or non-JSON response, malformed JSON, invalid envelope, rejected proposal or changed revision. The run SHALL stop at the last completed step, keep every result, not roll back, re-run, retry or guess, and exit with `1`.

#### Scenario: Adapter unavailable
- **WHEN** the adapter cannot be reached after two completed steps
- **THEN** both results remain in state, the run is reported failed and the process exits with `1`

#### Scenario: Malformed response
- **WHEN** the response is not valid JSON or lacks the required envelope
- **THEN** no step is guessed, completed results stay intact and the process exits with `1`

#### Scenario: Invalid proposal
- **WHEN** a structurally valid response proposes an unknown command
- **THEN** the proposal is rejected, completed results stay intact and the process exits with `1`

### Requirement: Failure state

On a generation failure the run SHALL be persisted as `failed` without inventing a `failedStep`; completed step records SHALL remain readable. The failure kind and a secret-free message SHALL appear in the report.

#### Scenario: State preserved
- **WHEN** generation fails after two completed steps
- **THEN** the state file still contains both step results and the run status is `failed`

#### Scenario: No invented step
- **WHEN** the failure happened before a proposal was accepted
- **THEN** `failedStep` is absent and the report names the generation failure kind

### Requirement: Adaptive run exit codes

An adaptive run SHALL exit with `0` when it completes by a stop decision or by the generated-step limit, with `1` when a step fails or generation fails after the run has started, and with `2` when the document or the generation configuration is invalid before the first step runs.

#### Scenario: Successful adaptive run
- **WHEN** all declared steps succeed and the generator stops
- **THEN** the process exits with `0`

#### Scenario: Invalid document before execution
- **WHEN** the adaptive document or its generation block fails validation
- **THEN** the process exits with `2` and no step runs

#### Scenario: Failure after work started
- **WHEN** generation fails after at least one step completed
- **THEN** the process exits with `1` and the completed state remains
