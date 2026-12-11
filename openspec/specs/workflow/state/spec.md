# workflow/state Specification

## Purpose

Defines how workflow progress is persisted, resumed after interruption and isolated between workflow runs so a failed process does not lose completed work or corrupt other workflow runs.

## Requirements

### Requirement: Persist after each step
The workflow engine SHALL persist the workflow run state after every completed step, including completed step ids and their results. State SHALL be durable before the next step starts.

#### Scenario: State after first step
- **WHEN** the first of three steps completes
- **THEN** the persisted state records that step and its result

#### Scenario: State before next step
- **WHEN** a step completes and the next step is about to start
- **THEN** the completed step is already durable

### Requirement: Resume from last completed step
A new process SHALL be able to resume an interrupted workflow run from the last completed step. Completed steps SHALL NOT execute again during the same workflow run.

#### Scenario: Resume after interruption
- **WHEN** a workflow run is interrupted after step two and resumed
- **THEN** execution continues with step three

#### Scenario: Repeated resume is safe
- **WHEN** resume is requested twice for the same workflow run
- **THEN** completed steps remain completed and are not duplicated

### Requirement: Workflow run isolation
Each workflow run SHALL have its own identity and state. State from one workflow run SHALL NOT be read or modified by another workflow run, whether it belongs to the same workflow or a different one.

#### Scenario: Two workflow runs
- **WHEN** the same workflow is started twice with different workflow run ids
- **THEN** their completed steps and results remain separate

#### Scenario: Different workflow ids
- **WHEN** two workflows use the same step names
- **THEN** their state does not collide

### Requirement: Corrupt or incompatible state
If persisted state is unreadable or was written by an incompatible state version, the engine SHALL fail with an explicit error and SHALL NOT silently start over.

#### Scenario: Corrupt state file
- **WHEN** the state cannot be parsed
- **THEN** resume fails and reports the corrupted workflow run

#### Scenario: Incompatible version
- **WHEN** the state version is newer than the engine supports
- **THEN** resume fails and names the unsupported version

### Requirement: State location
Workflow state SHALL be stored under the application data location selected by the runtime and SHALL NOT be written into the project working directory by default.

#### Scenario: Project stays clean
- **WHEN** a workflow runs from inside a project
- **THEN** its state is written outside that project unless explicitly configured otherwise

### Requirement: State document and version

The state of a run SHALL be one JSON document carrying `stateVersion`, `runId`, `workflowId`, `workflowDigest`, `status`, start and update timestamps and the completed step records with their exit code and captured output. The document SHALL be versioned by `stateVersion`; a version newer than the engine supports SHALL be refused with an explicit error.

#### Scenario: Completed step is recorded
- **WHEN** a step completes
- **THEN** the document records its id, exit code, stdout and stderr

#### Scenario: Newer state version
- **WHEN** the document declares a `stateVersion` the engine does not support
- **THEN** the run is refused and the message names the unsupported version

### Requirement: Atomic state writes

The engine SHALL write state through a temporary file in the run's directory followed by an atomic rename, after every completed step and before the next step starts, and once for the final status. A crash or a failed write SHALL leave the previous complete document readable and SHALL NOT produce a partially written document that a later resume accepts.

#### Scenario: Interrupted write
- **WHEN** the process stops while state is being written
- **THEN** resume reads the previous complete document and the incomplete temporary file is ignored

#### Scenario: Durable before next step
- **WHEN** a step has completed and the next step is about to start
- **THEN** its record is already present in the atomically replaced document

### Requirement: State location and naming

By default state SHALL be stored under the platform application-data directory selected by the runtime, in a workflow-specific run file: `<root>/<workflowId>/<runId>.json`. The default SHALL NOT be the project working directory or a configuration directory. An explicit state directory option SHALL override the root.

#### Scenario: Project stays clean
- **WHEN** a workflow runs from inside a project without an explicit state directory
- **THEN** no run file is created inside that project

#### Scenario: Identical step ids in two workflows
- **WHEN** two workflows with different names declare the same step ids
- **THEN** their run files live in different directories and do not collide

### Requirement: Run selection for resume

Resume SHALL continue either the run named explicitly or, when no run id is given, the newest run of that workflow with status `running`. A run whose status is `completed` or `failed` SHALL NOT be resumed. An unknown run id SHALL be an error. Before executing any step, resume SHALL verify that the stored `workflowId` and `workflowDigest` match the current workflow document.

#### Scenario: Newest interrupted run selected
- **WHEN** `resume` is invoked without a run id and two runs of the workflow are interrupted
- **THEN** the newest `running` run continues

#### Scenario: Finished run refused
- **WHEN** `resume` targets a run with status `completed` or `failed`
- **THEN** it exits with code `2` and no step runs

#### Scenario: Edited workflow refused
- **WHEN** the workflow document changed after the run started
- **THEN** resume reports the digest mismatch and executes no step

### Requirement: State failures are specification errors

An unreadable, corrupt, incompatible or mismatched state document SHALL fail the invocation with exit code `2` before any step runs. The message SHALL name the workflow and run and the state path. The engine SHALL NOT silently start over, overwrite or delete the existing state.

#### Scenario: Corrupt document is preserved
- **WHEN** the state document cannot be parsed
- **THEN** resume exits with code `2`, names the run and the path, and leaves the file unchanged

#### Scenario: No silent restart
- **WHEN** resume cannot read the selected run
- **THEN** no step executes and a new run is not started in its place
