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
