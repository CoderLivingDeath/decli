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
