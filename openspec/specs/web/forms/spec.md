# web/forms Specification

## Purpose

Defines how web forms are generated from a CLI specification so browser input follows the same arguments, options, defaults and validation as the terminal.

## Requirements

### Requirement: Generation from the specification
The form generator SHALL derive fields from the normalized command specification. It SHALL NOT require a separate declaration of fields for the web interface.

#### Scenario: Command added once
- **WHEN** a command declares two arguments and one option
- **THEN** the generated form shows exactly those fields with their descriptions

#### Scenario: No interface-specific declaration
- **WHEN** a command is prepared for the browser
- **THEN** no additional field metadata is authored outside the CLI specification

### Requirement: Field mapping
The generator SHALL map value types to controls: `string` and `path` to text input, `int` and `float` to numeric input, `boolean` to a checkbox, `choices` to a selection control and `json` to a text area. Variadic arguments and repeatable options SHALL accept multiple values.

#### Scenario: Choices become a selection
- **WHEN** an option declares `choices`
- **THEN** the form offers only those values

#### Scenario: Repeatable option
- **WHEN** an option is repeatable
- **THEN** the form allows adding and removing multiple values

### Requirement: Defaults and required fields
The form SHALL prefill declared defaults and SHALL mark required arguments and options. Submitting a form with a missing required value SHALL produce the same usage error as the CLI.

#### Scenario: Default prefilled
- **WHEN** an argument declares a default
- **THEN** the form shows that value before submission

#### Scenario: Required field empty
- **WHEN** the user submits without filling a required field
- **THEN** the submission is rejected with the same message the CLI reports

### Requirement: Binding parity
Submitted form values SHALL pass through the same coercion, validation order and context construction as CLI values. The resulting handler input SHALL be equivalent for equivalent input.

#### Scenario: Same values, same handler input
- **WHEN** the same argument and option values are submitted through the form and the CLI
- **THEN** the handler receives the same typed values

#### Scenario: Invalid value rejected
- **WHEN** a value fails its declared validator
- **THEN** the form shows the validator message and does not execute the command

### Requirement: Unsupported specifications
When a command cannot be represented by the form generator, the interface SHALL report the limitation and offer the terminal entry point instead of silently dropping fields.

#### Scenario: Unrepresentable field
- **WHEN** a command contains a construct the generator cannot render
- **THEN** the form view explains the limitation and does not submit a partial command

### Requirement: Form submission mapping

Submitted field values SHALL be translated into the CLI argument vector without changing values: positional arguments in declaration order, options by name, repeatable and variadic values repeated in submission order, boolean values as the option or its negation, and unset optional fields omitted so declared defaults apply.

#### Scenario: Untouched default stays in effect

- **WHEN** an optional option with a default is left untouched in the form
- **THEN** it is not passed on the command line and the handler receives the declared default

#### Scenario: Boolean cleared from a true default

- **WHEN** a boolean option defaults to true and the user unchecks it
- **THEN** the value is submitted as the negated option and the handler receives `false`

#### Scenario: Repeated values keep their order

- **WHEN** the user enters several values for a repeatable option
- **THEN** the handler receives them in the order shown in the form

### Requirement: Command availability in the form view

The form view SHALL list every non-hidden command of an application and SHALL mark deprecated commands without preventing execution. A command the generator cannot represent SHALL be listed as unavailable together with the CLI invocation that runs it.

#### Scenario: Hidden and deprecated commands

- **WHEN** an application declares a hidden command and a deprecated command
- **THEN** the hidden command is absent from the form view and the deprecated one is shown as deprecated but can be submitted

#### Scenario: Unrepresentable command

- **WHEN** a command contains a construct the form generator cannot render
- **THEN** the view marks it unavailable, shows the equivalent `decli run` invocation and offers no partial submit
