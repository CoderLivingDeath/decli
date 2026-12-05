# workflow/steps Specification

## Purpose

Defines linear workflow execution: how steps are ordered, when the next step starts, what a step produces and how failures stop a workflow run.

## Requirements

### Requirement: Workflow definition
A workflow SHALL declare an ordered list of steps, each with a unique identifier, a command or action and its inputs. A step MAY declare dependencies on earlier steps. The workflow SHALL be validated before the first step runs.

#### Scenario: Valid definition
- **WHEN** a workflow declares three ordered steps with unique ids
- **THEN** the workflow is accepted and the first step becomes runnable

#### Scenario: Duplicate step id
- **WHEN** two steps share an identifier
- **THEN** the workflow is rejected before any step executes

### Requirement: Sequential execution
Steps SHALL execute in declared order, and a step SHALL start only after the previous step has completed successfully. Independent steps SHALL NOT execute concurrently in the linear MVP.

#### Scenario: Order preserved
- **WHEN** steps `inspect`, `prepare` and `verify` are declared in that order
- **THEN** `prepare` starts only after `inspect` succeeds

#### Scenario: No parallel start
- **WHEN** two steps have no dependency between them
- **THEN** the second still waits for the first to complete

### Requirement: Step result capture
Each completed step SHALL produce a result containing at least the executed command's exit code and output. The result SHALL be available to later steps and to the workflow report.

#### Scenario: Result recorded
- **WHEN** a step's command exits with code `0` and writes output
- **THEN** its result records the code and output

#### Scenario: Non-zero command exit code is a failure
- **WHEN** a step's command exits with a non-zero code
- **THEN** the step is marked failed

### Requirement: Failure stops the workflow
A failed step SHALL stop the workflow. Steps after it SHALL NOT execute, and the workflow SHALL report the failing step and its result.

#### Scenario: Middle step fails
- **WHEN** the second of three steps fails
- **THEN** the third step does not run and the report identifies the second step

#### Scenario: No automatic rerun
- **WHEN** a step fails
- **THEN** the workflow does not rerun the step automatically

### Requirement: Dependency validation
A step that depends on a missing or later step SHALL be rejected before execution. A dependency cycle SHALL also be rejected.

#### Scenario: Forward dependency
- **WHEN** a step depends on a step declared after it
- **THEN** the workflow is rejected

#### Scenario: Dependency cycle
- **WHEN** steps depend on each other cyclically
- **THEN** the workflow is rejected before any step runs

### Requirement: Workflow exit codes
A successful workflow run SHALL exit with `0`. A workflow that stops because a step failed SHALL exit with `1`. A workflow definition that fails validation before execution SHALL exit with `2`.

#### Scenario: Failed step exits 1
- **WHEN** a workflow stops on a failed step
- **THEN** the workflow process exits with code `1`

#### Scenario: Invalid definition exits 2
- **WHEN** a workflow definition fails validation
- **THEN** the workflow process exits with code `2` and no step runs
