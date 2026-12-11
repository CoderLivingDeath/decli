# Spec Delta

## ADDED Requirements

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
