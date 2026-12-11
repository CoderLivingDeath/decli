# cli/config Specification

## Purpose

Defines how DeclI loads and validates declarative CLI configurations across supported syntaxes, including file composition, so every consumer receives the same normalized specification.

## Requirements

### Requirement: Format selection by extension
The loader SHALL select a parser from the configuration file extension: `.json`, `.toml`, `.yaml`/`.yml`, `.ts`/`.mts`/`.cts`, and `.js`/`.mjs`/`.cjs`. An unsupported extension SHALL be rejected and, when the configuration is run, reported as a specification error with exit code `2`.

#### Scenario: Supported formats load
- **WHEN** the same logical configuration is saved as JSON, TOML, YAML and TypeScript
- **THEN** each file loads successfully and produces an equivalent normalized configuration

#### Scenario: Unsupported extension is rejected
- **WHEN** the configuration path ends with an extension the loader does not support
- **THEN** loading fails with a specification error and exit code `2`

### Requirement: Schema validation
A configuration SHALL declare `specVersion: 1`, a kebab-case `name` and a non-empty `commands` map. Unknown fields SHALL be load errors, and reserved command names (`help`, `version`) and reserved global flags SHALL NOT be used by a configuration.

#### Scenario: Unknown field fails loading
- **WHEN** a configuration contains a field not defined by the schema
- **THEN** loading fails with an error that names the field path and exit code `2`

#### Scenario: Reserved name is rejected
- **WHEN** a command or alias uses `help` or `version`
- **THEN** validation fails before any handler is resolved

### Requirement: Include expansion
A `$include` directive SHALL embed a fragment from another file at any value position. The directive object SHALL contain only `$include`; paths SHALL resolve relative to the file containing the directive; object targets SHALL merge shallowly and reject duplicate keys; array targets SHALL concatenate, and an array-valued include used as an array element SHALL be spliced. Cycles SHALL be load errors.

#### Scenario: Object merge and array splice
- **WHEN** a command includes one fragment that adds `description` and another that adds options
- **THEN** the resolved command contains both without duplicate keys

#### Scenario: Include cycle fails
- **WHEN** two files include each other directly or transitively
- **THEN** loading fails with a cycle error and exit code `2`

### Requirement: Cross-format equivalence
Configurations that are semantically identical in JSON, TOML, YAML and TypeScript SHALL produce the same normalized configuration, command tree, defaults, choices and validation outcome.

#### Scenario: Formats agree on the same CLI
- **WHEN** the four reference configurations are loaded and executed with the same arguments
- **THEN** help output, bound values and exit codes match

#### Scenario: Type differences normalize
- **WHEN** TOML and YAML represent numeric defaults with different lexical forms
- **THEN** binding applies the declared type and produces the same value

### Requirement: TypeScript configuration exports
A TypeScript or JavaScript configuration file SHALL provide either a default export or a named `config` export. Inline handler and validator functions SHALL be accepted only from module configurations; JSON, TOML and YAML SHALL reference external modules instead.

#### Scenario: Named export loads
- **WHEN** a TypeScript configuration exports `config` by name
- **THEN** the loader uses it as the configuration object

#### Scenario: Inline function in JSON is rejected
- **WHEN** a JSON configuration declares a handler as a function value
- **THEN** loading fails because JSON cannot express a function

### Requirement: Reserved dry-run flag

The configuration schema SHALL treat `--dry-run` as a reserved global flag. A described option whose long name is `dry-run` SHALL be a load error, alongside the existing reserved flags.

#### Scenario: Config declares dry-run

- **WHEN** a command declares the long option `dry-run`
- **THEN** configuration validation fails and names the reserved flag
