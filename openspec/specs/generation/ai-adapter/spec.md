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
An adapter SHALL NOT execute commands, modify workflow state or access the client filesystem. It SHALL be treated as a proposal source only.

#### Scenario: Adapter attempts execution
- **WHEN** an adapter asks the runtime to run a command directly
- **THEN** the request is refused; execution remains an explicit client step

#### Scenario: Adapter state access
- **WHEN** an adapter requests changes to persisted workflow state
- **THEN** the runtime rejects the change

### Requirement: Replaceable providers
The adapter interface SHALL allow a different provider implementation without changing workflow semantics. A test adapter that works without network access SHALL satisfy the same contract.

#### Scenario: Test adapter
- **WHEN** the workflow engine is tested with a local deterministic adapter
- **THEN** the workflow produces the same step sequence without network calls

#### Scenario: Provider swap
- **WHEN** an adapter implementation is replaced
- **THEN** proposal validation and execution rules remain unchanged
