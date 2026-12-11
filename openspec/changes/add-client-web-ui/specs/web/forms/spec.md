# Spec Delta

## ADDED Requirements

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
