# generation/ai-adapter Specification

## Purpose

Defines the replaceable adapter contract used by adaptive generation so different AI providers can propose workflow steps without gaining execution or credential access.

## Requirements

### Requirement: Adapter input
An adapter SHALL receive the workflow specification, the completed step history, the latest step result and the remaining context supplied by the client. It SHALL NOT receive registry tokens, signing keys or unrequested local file contents.

#### Scenario: Context is explicit
- **WHEN** an adapter is invoked
- **THEN** its input contains only the documented request fields

#### Scenario: Secrets excluded
- **WHEN** the client holds a registry token during generation
- **THEN** that token is not included in the adapter input

### Requirement: Adapter output
An adapter SHALL return a step proposal containing an action, its inputs and a rationale, or a stop decision. Free-form text without a structured proposal SHALL be treated as invalid output.

#### Scenario: Structured proposal
- **WHEN** an adapter returns a proposal with an action and inputs
- **THEN** the client can validate it as a step

#### Scenario: Prose response rejected
- **WHEN** an adapter returns only unstructured text
- **THEN** the client rejects the response as invalid

### Requirement: Adapter isolation

An adapter SHALL NOT execute commands, modify workflow state or access the client filesystem, and SHALL be treated as a proposal source only. The contract SHALL NOT expose a runtime context, state store, filesystem handle, configuration loader or execution function, and the runtime SHALL NOT honour a request from an adapter to run a command, write state or mutate a result.

#### Scenario: Adapter attempts execution
- **WHEN** an adapter asks the runtime to run a command directly
- **THEN** the request is refused and execution remains an explicit client step

#### Scenario: Adapter state access
- **WHEN** an adapter requests changes to persisted workflow state
- **THEN** the runtime rejects the change

#### Scenario: No execution capability is passed
- **WHEN** an adapter is invoked
- **THEN** its arguments contain only request data and an optional abort signal

### Requirement: Replaceable providers
The adapter interface SHALL allow a different provider implementation without changing workflow semantics. A test adapter that works without network access SHALL satisfy the same contract.

#### Scenario: Test adapter
- **WHEN** the workflow engine is tested with a local deterministic adapter
- **THEN** the workflow produces the same step sequence without network calls

#### Scenario: Provider swap
- **WHEN** an adapter implementation is replaced
- **THEN** proposal validation and execution rules remain unchanged

### Requirement: Adapter interface

An adapter SHALL implement one call, `propose(request, options)`, where `request` is the normalized generation request and `options` may carry an `AbortSignal`. The call SHALL return `unknown`; only the client SHALL parse and validate the result. An adapter SHALL have a stable identifier for reports and SHALL be called at most once per generation turn.

#### Scenario: One call per turn
- **WHEN** a step completes and the run continues
- **THEN** the client invokes `propose` exactly once for that turn

#### Scenario: Adapter returns an object
- **WHEN** an adapter returns a candidate proposal
- **THEN** the client validates it before treating it as a step

### Requirement: Adapter request data

An adapter SHALL receive only the documented request fields: `protocolVersion`, `runId`, a normalized `workflow` with name, digest and step id/command/source entries, a `commands` catalogue, the completed step `history`, `lastResult`, `remainingSteps` and `limits`. It SHALL NOT receive the environment map, the working directory, absolute config paths, static step input values, registry tokens, signing keys or unrequested local file contents.

#### Scenario: Documented fields only
- **WHEN** an adapter is invoked
- **THEN** the request contains exactly the documented fields and no others

#### Scenario: Local paths excluded
- **WHEN** the workflow is launched from an absolute project directory
- **THEN** no absolute path or environment value appears in the request

### Requirement: Request size limits

The client SHALL cap each step's `stdout` and `stderr` in the request at 16 KiB and the whole request at 1 MiB. If the request exceeds the total cap, it SHALL truncate the oldest history outputs first, retain every step id, exit code and the latest result, and set `truncated: true` on affected entries.

#### Scenario: Large step output
- **WHEN** a completed step produced more than 16 KiB on one stream
- **THEN** the request carries the capped text and `truncated: true`

#### Scenario: Total cap
- **WHEN** the history would push the request over 1 MiB
- **THEN** the oldest outputs are truncated first and ids, exit codes and `lastResult` remain

### Requirement: Response size limit

The adapter response SHALL be capped at 256 KiB; a larger response SHALL be rejected as a generation failure before any proposal is parsed.

#### Scenario: Oversized response
- **WHEN** the adapter returns a body larger than 256 KiB
- **THEN** the client rejects it without executing a step

### Requirement: Adapter token handling

The generator token SHALL be read from the environment variable named by `tokenEnv` at request time and SHALL be sent only in the HTTP authorization header. It SHALL NOT appear in the request body, persisted state, report or logs.

#### Scenario: Token not in the body
- **WHEN** a token is configured and a request is sent
- **THEN** the token appears in the authorization header and not in the serialized request

#### Scenario: Token not persisted
- **WHEN** a run finishes or fails
- **THEN** the state and report contain no token value

### Requirement: Credential allowlist

`tokenEnv` SHALL match `^[A-Z_][A-Z0-9_]*$` and SHALL be refused when it names a client credential such as `DECLI_TOKEN`, `DECLI_ADMIN_TOKEN`, `DECLI_SIGNING_KEY` or `DECLI_PRIVATE_KEY`.

#### Scenario: Client credential refused
- **WHEN** `tokenEnv` names `DECLI_TOKEN`
- **THEN** the generation configuration is rejected before any step runs

#### Scenario: Invalid variable name
- **WHEN** `tokenEnv` contains a lowercase or shell-unsafe character
- **THEN** the generation configuration is rejected before any step runs

### Requirement: Error redaction

Errors and report lines SHALL name the adapter id and endpoint origin and SHALL NOT echo the authorization header or the raw response body.

#### Scenario: Logs redacted
- **WHEN** the HTTP adapter receives an error
- **THEN** the report contains the status or failure kind but not the token or response body

### Requirement: HTTP adapter request

The MVP HTTP adapter SHALL send `POST` with `content-type: application/json`, `accept: application/json` and the request body to an absolute endpoint. It SHALL require HTTPS for a non-loopback endpoint, MAY allow plain HTTP for `localhost`, `127.0.0.1` or `::1`, and SHALL disable redirects.

#### Scenario: Redirect refused
- **WHEN** the endpoint answers with a redirect
- **THEN** the adapter does not follow it and the authorization header is not forwarded

#### Scenario: Plain HTTP off loopback
- **WHEN** the endpoint uses plain HTTP on a non-loopback host
- **THEN** the document is rejected before any request

### Requirement: HTTP adapter failure

The HTTP adapter SHALL apply the configured timeout with an abort signal and make one attempt per request. A non-2xx status, a non-JSON content type, an oversized body, a timeout, a network error or invalid JSON SHALL be a generation failure; the adapter SHALL NOT retry, fall back to another endpoint or invent a proposal.

#### Scenario: Server error
- **WHEN** the endpoint returns `500`
- **THEN** the run reports adapter unavailability and exits with `1`

#### Scenario: Timeout
- **WHEN** the endpoint does not answer within `timeoutMs`
- **THEN** the request is aborted and the run reports a generation failure

### Requirement: Adapter output validation

An adapter SHALL be treated as a proposal source only. Its return value SHALL be parsed and validated by the client, and an adapter SHALL NOT be able to mark a proposal as validated, execute it or bypass envelope and proposal checks. Unstructured text, an unknown protocol version, an unknown decision and unknown fields SHALL be rejected.

#### Scenario: Adapter returns prose
- **WHEN** an adapter returns a plain string
- **THEN** the client rejects it as invalid output

#### Scenario: Adapter marks its own proposal valid
- **WHEN** an adapter returns a `validated` or `status` field
- **THEN** the unknown field makes the response invalid

### Requirement: Replaceable adapters and factory

The client SHALL select the adapter from the `generation.adapter` value through a factory and SHALL allow an adapter to be injected for tests. A deterministic in-process adapter SHALL satisfy the same contract and SHALL produce the same validated step sequence without network access. Replacing an adapter implementation SHALL NOT change envelope validation, proposal validation, execution or exit codes.

#### Scenario: Injected test adapter
- **WHEN** the workflow engine is tested with a deterministic adapter
- **THEN** it produces the expected step sequence with no network call

#### Scenario: Adapter swap
- **WHEN** the HTTP adapter is replaced by another implementation
- **THEN** the same proposal rules and local execution path apply
