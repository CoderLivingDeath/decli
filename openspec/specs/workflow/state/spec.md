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
