# cli/watch Specification

## Purpose

Defines watch mode: re-running a command when the configuration directory changes, with debouncing, error recovery and clean shutdown.

## Requirements

### Requirement: Watch invocation

The runner SHALL accept `decli --watch <config> <command> [args...]` and the short form `-w`, where the flag appears before the configuration path. The described CLI grammar and the scope of `--help` and `--version` SHALL be unchanged.

#### Scenario: Watch flag before config

- **WHEN** the user runs `decli --watch ./cli.json greet World`
- **THEN** the command runs once immediately and the process watches `./cli.json`

#### Scenario: Config option named watch

- **WHEN** a described command declares its own `--watch` option
- **THEN** that option is parsed by the described CLI, because the runner flag is only recognized before the config path

### Requirement: Reload and rerun

After the initial run, the watcher SHALL rerun the same invocation when the configuration file changes. It SHALL watch the containing directory and match the configuration file name, so rename-and-replace saves trigger a rerun. It SHALL run one invocation at a time and coalesce changes that arrive during a run into one follow-up run.

#### Scenario: Config change reruns

- **WHEN** the configuration file is rewritten while watch is active
- **THEN** the command runs again with the reloaded configuration

#### Scenario: Changes during a run

- **WHEN** several writes happen while a run is in progress
- **THEN** exactly one follow-up run starts after the current one finishes

#### Scenario: Unrelated file

- **WHEN** another file in the same directory changes
- **THEN** the command does not rerun

### Requirement: Error resilience

A failing run SHALL keep its normal exit code and SHALL NOT stop the watcher. A later valid configuration SHALL run normally.

#### Scenario: Invalid configuration

- **WHEN** the edited configuration fails schema validation
- **THEN** the run reports the error with exit code `2` and the watcher keeps watching

#### Scenario: Recovery

- **WHEN** the configuration is fixed after a failed run
- **THEN** the next run executes the command with exit code `0`

### Requirement: Stop

Watch SHALL stop on Ctrl+C, and an embedder-provided `AbortSignal` SHALL close the watcher, cancel a pending debounce and resolve with the last run's exit code. Watch SHALL NOT change the `0/1/2` exit-code meanings or the help format.

#### Scenario: Abort

- **WHEN** the embedder aborts the signal
- **THEN** no further runs start and `watchCli` resolves with the last run's exit code

#### Scenario: Ctrl+C

- **WHEN** the user presses Ctrl+C
- **THEN** the process terminates through the default signal behaviour
