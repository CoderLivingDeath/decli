# cli/i18n Specification

## Purpose

Defines per-invocation locale selection and translation of built-in runtime help and error messages, while keeping config-authored text unchanged.

## Requirements

### Requirement: Locale selection

The runtime SHALL select the locale per invocation. An explicit `locale` option SHALL win; otherwise `DECLI_LANG`, `LC_ALL`, `LC_MESSAGES` and `LANG` SHALL be consulted in that order. The primary subtag SHALL be matched case-insensitively, `ru` SHALL select Russian and every other value SHALL select English. English SHALL be the default.

#### Scenario: DECLI_LANG selects Russian

- **WHEN** `DECLI_LANG=ru` and the user requests help
- **THEN** built-in help is printed in Russian

#### Scenario: System locale selects Russian

- **WHEN** `LANG=ru_RU.UTF-8` is the only locale variable
- **THEN** Russian is selected

#### Scenario: Explicit option wins

- **WHEN** the environment says `ru` but the caller passes `locale: "en"`
- **THEN** the output is English

#### Scenario: Unknown locale

- **WHEN** the locale is `de` or empty
- **THEN** English is used

### Requirement: Localized help

Built-in help SHALL be available in English and Russian: runner help, `Usage`, command, argument, option, example, alias and deprecation labels, global option descriptions, and argument/option notes. Locale changes SHALL replace labels and descriptions only; indentation, column alignment, section order and the usage grammar SHALL be unchanged.

#### Scenario: Russian command help

- **WHEN** a user requests command help with Russian selected
- **THEN** section labels and notes are Russian while the usage structure stays the same

#### Scenario: English format unchanged

- **WHEN** English is selected
- **THEN** help layout and wording match the pre-i18n output apart from options added by other changes

### Requirement: Localized runtime errors

Runtime errors produced by the runner, argument parser, binder, command resolution and handler-reference resolution SHALL be available in English and Russian, including the `error:` and `Usage:` prefixes and watch-mode messages.

#### Scenario: Unknown command in Russian

- **WHEN** the user invokes an unknown command with Russian selected
- **THEN** the error text and usage prefix are Russian and the exit code remains `2`

#### Scenario: Exit codes unchanged

- **WHEN** a localized usage or specification error occurs
- **THEN** the exit code remains `2`, and handler failures remain `1`

### Requirement: Untranslated content boundary

Text authored in the configuration (command descriptions, examples, aliases, validator messages, defaults and choices content) and storage, schema, XML script and platform diagnostics SHALL NOT be translated by the runtime.

#### Scenario: Config description stays as authored

- **WHEN** Russian is selected and a command description is English
- **THEN** that description is printed unchanged

#### Scenario: Validator message stays as authored

- **WHEN** a value validator returns a Russian or English message
- **THEN** the runtime prints it unchanged

### Requirement: Concurrency safety

Locale selection SHALL be per invocation and SHALL NOT use mutable module-global state, so concurrent runs with different locales do not affect each other.

#### Scenario: Concurrent locales

- **WHEN** two runs are started concurrently with different explicit locales
- **THEN** each run produces text in its own locale
