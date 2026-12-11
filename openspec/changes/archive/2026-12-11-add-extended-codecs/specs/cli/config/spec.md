# Spec Delta

## ADDED Requirements

### Requirement: XML single-file application routing

The loader SHALL route a path ending in `.decli.xml` (case-insensitive) to the XML single-file application loader before the standalone extension table. The XML application SHALL contain one `<config lang="json|toml|yaml">` and zero or more `<script id="..." lang="ts|js">` elements inside one `<decli>` root. A plain `.xml` file and every other extension outside the standalone table SHALL remain a specification error with exit code `2`.

#### Scenario: XML application loads

- **WHEN** the configuration path ends in `.decli.xml` with a valid `<decli>` document
- **THEN** the loader parses the config body and scripts without requiring separate configuration or handler files

#### Scenario: Plain XML is rejected

- **WHEN** the configuration path ends in `.xml` but not `.decli.xml`
- **THEN** loading fails as an unsupported extension with exit code `2`

### Requirement: XML config body and script references

The `<config>` body SHALL be parsed with the declared JSON, TOML or YAML syntax, SHALL support `$include` relative to the XML file's directory, and SHALL be validated by the same strict configuration schema. Every `handler` or validator reference in that body SHALL use `script:<id>#<export>`; all scripts SHALL be registered before references resolve, and an unknown id, missing export or malformed reference SHALL fail with exit code `2` before any handler runs.

#### Scenario: Include relative to the XML file

- **WHEN** the config body includes `./fragments/command.yaml`
- **THEN** the fragment resolves next to the XML file and the merged body passes the same schema

#### Scenario: Missing export

- **WHEN** a reference is `script:main#run` and the script has no `run` export
- **THEN** loading fails with exit code `2` and no command is registered

#### Scenario: Path base is unchanged

- **WHEN** an option has `type: "path"` and the run starts from another directory
- **THEN** the value resolves against the run's `cwd`, not the XML directory
