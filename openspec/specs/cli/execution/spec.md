# cli/execution Specification

## Purpose

Defines the observable execution contract of the DeclI runtime: how commands are invoked, how arguments become values, when validators and hooks run, and which exit code a caller receives.

## Requirements

### Requirement: Invocation grammar and flag scope
The runner SHALL accept `decli <config> <command> [args...] [options...]`, where the configuration path is the first positional argument. `--help` and `--version` before the path SHALL be handled by the runner; after the path they SHALL be handled by the described CLI. Group commands SHALL resolve nested command names and aliases.

#### Scenario: Runner flag before config
- **WHEN** the user runs `decli --help`
- **THEN** the runner prints its own usage and exits with code `0`

#### Scenario: CLI flag after config
- **WHEN** the user runs `decli ./cli.json greet --help`
- **THEN** the described CLI prints help for `greet`, not the runner help

#### Scenario: Alias resolves to command
- **WHEN** a command declares an alias and the user invokes that alias
- **THEN** the aliased command executes with the same binding rules

### Requirement: Argument tokenization
The parser SHALL support `--name value`, `--name=value`, `--no-name` for booleans, short flags with attached or separate values, grouped boolean short flags, and `--` to terminate option parsing. A token such as `-5` SHALL be treated as a positional value unless its first character is a declared short flag. Unknown options and extra positionals SHALL be usage errors.

#### Scenario: Option terminator
- **WHEN** the user passes `--` followed by values beginning with a dash
- **THEN** every following token is bound as positional, not as an option

#### Scenario: Unknown option
- **WHEN** the user passes an option the command does not declare
- **THEN** the run fails with a usage error, prints usage and exits with code `2`

### Requirement: Value binding and precedence
The runtime SHALL convert raw tokens to the declared type (`string`, `int`, `float`, `boolean`, `path`, `json`) and SHALL apply values in the order CLI, environment, default. `required` SHALL be checked after defaults and environment are applied, and `choices` SHALL be checked for CLI and environment values after conversion. Variadic and repeatable values SHALL arrive as arrays.

#### Scenario: Environment supplies missing option
- **WHEN** an option declares `env` and the CLI omits it
- **THEN** the environment value is converted and bound

#### Scenario: Required value missing
- **WHEN** a required argument or option has no CLI, environment or default value
- **THEN** the run fails with a usage error and exit code `2`

### Requirement: Validation order
Value validators for arguments SHALL run before option validators, each in declaration order, after binding. The command-level validator SHALL run after all value validators. An absent optional value SHALL be skipped. A returned string or a thrown error SHALL become a usage error with exit code `2`.

#### Scenario: Validator rejects a value
- **WHEN** an argument validator throws or returns an error message
- **THEN** the command does not execute and the process exits with code `2`

#### Scenario: Optional value is skipped
- **WHEN** an optional argument is absent and declares a validator
- **THEN** its validator is not called

### Requirement: Hook execution
Hooks SHALL run for `beforeParse`, `afterParse`, `beforeRun`, `afterRun`, `help`, `log` and `onError`. Hooks of one event SHALL run by descending `priority` and then by declaration order. A `help` hook SHALL replace built-in help text, a `log` hook returning `false` SHALL suppress output, and an `onError` hook SHALL be able to replace the message and exit code.

#### Scenario: Priority ordering
- **WHEN** two `beforeRun` hooks declare different priorities
- **THEN** the higher-priority hook runs first

#### Scenario: Log suppression
- **WHEN** a `log` hook returns `false` for a message
- **THEN** that message is not written to the output sink

### Requirement: Exit codes
A successful run SHALL exit with `0`; a usage, specification or validation error SHALL exit with `2`; an uncaught exception from a handler or hook SHALL exit with `1`. A value or command validator that throws SHALL be reported as a usage error with exit code `2`. A numeric handler return SHALL be clamped to `0..255` and used as the exit code.

#### Scenario: Handler throws
- **WHEN** a handler throws an uncaught error
- **THEN** the error is reported and the process exits with code `1`

#### Scenario: Handler returns a number
- **WHEN** a handler returns `42`
- **THEN** the process exits with code `42`
