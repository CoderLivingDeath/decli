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

### Requirement: Workflow document

A workflow SHALL be a standalone document in JSON, TOML, YAML or TypeScript, loaded with the same extension rules and `$include` expansion as a CLI configuration. It SHALL declare `specVersion: 1`, a kebab-case `name`, an optional default `config` path and a non-empty ordered `steps` array.

#### Scenario: Same workflow in four formats
- **WHEN** one workflow is saved as JSON, TOML, YAML and TypeScript
- **THEN** each document produces the same workflow name and the same ordered step plan

### Requirement: Step declaration

Each step SHALL declare a unique `id` and a `command` path, and MAY declare `config`, `args`, `options` and `dependsOn` over earlier step ids. The document SHALL be validated by a strict schema, and unknown fields SHALL be rejected before execution.

#### Scenario: Unknown step field
- **WHEN** a step declares a field the workflow schema does not define
- **THEN** the workflow is rejected before any step executes

### Requirement: Step input translation

The engine SHALL translate a step's `args` and `options` into the referenced command's argv using that command's specification: arguments in declaration order, options by declared name, booleans as positive or negated flags, repeated values repeated, and JSON-typed values as JSON text. The command's own binding, defaults, environment, validators and error handling SHALL apply unchanged.

#### Scenario: Declared names become argv
- **WHEN** a step declares an argument and a repeatable option from the command specification
- **THEN** the invoked command receives the same bound values as the equivalent command line

### Requirement: Step result references

A string `args` or `options` value MAY reference an earlier completed step as `${steps.<id>.exitCode}`, `${steps.<id>.stdout}` or `${steps.<id>.stderr}`. No other expression SHALL be evaluated, and a reference to an unknown or later step SHALL be rejected before execution.

#### Scenario: Result reference
- **WHEN** a later step uses `${steps.prepare.exitCode}` in an option value
- **THEN** the value is replaced with the stored exit code of the completed `prepare` step

#### Scenario: Forward reference is rejected
- **WHEN** a step references a step declared after it
- **THEN** the workflow is rejected before any step executes

### Requirement: Definition validation before execution

Before the first step runs, the engine SHALL resolve every step's configuration and command path and verify every declared argument or option name against that command specification. It SHALL also reject duplicate step ids, dependencies on missing or later steps, dependency cycles and unknown result references. Any such failure SHALL exit with code `2` and SHALL execute no step. A command that later fails its own argument binding SHALL be treated as a failed step, not as a definition error.

#### Scenario: Unknown command
- **WHEN** a step names a command the referenced configuration does not declare
- **THEN** the workflow exits with code `2` and no handler runs

#### Scenario: Binding failure at run time
- **WHEN** a step's translated arguments fail the command's own required check
- **THEN** the step is marked failed and the workflow exits with code `1`

### Requirement: Workflow entry points

The engine SHALL expose programmatic functions to start a new run and to resume an existing run, returning the run result without terminating the process. The CLI SHALL expose `decli workflow run <workflow-file>` and `decli workflow resume <workflow-file> [--run <id>]` as a reserved platform verb resolved by the existing file-first rule. The existing `decli <config> <command>` grammar, flag placement and exit-code meanings SHALL remain unchanged.

#### Scenario: CLI starts a workflow
- **WHEN** the user runs `decli workflow run ./release.json`
- **THEN** a new run starts and its run id and outcome are reported

#### Scenario: Config named like the verb
- **WHEN** a CLI configuration is named `workflow` and the user runs `decli ./workflow status`
- **THEN** the configuration is dispatched as before and is not treated as the platform verb

### Requirement: Workflow report

A workflow run SHALL report every step's identifier and outcome and SHALL end with the workflow name, run id and final status. On failure the report SHALL identify the failing step and include its exit code and captured output. On resume the report SHALL mark steps completed by an earlier process as skipped rather than executed.

#### Scenario: Failure is reported
- **WHEN** the second of three steps fails
- **THEN** the report names the second step and shows its exit code and captured output

#### Scenario: Resume report
- **WHEN** a resumed run skips two completed steps
- **THEN** the report shows those steps as previously completed and the third step as the one that ran
