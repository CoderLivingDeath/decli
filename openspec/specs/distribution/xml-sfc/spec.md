# distribution/xml-sfc Specification

## Purpose

Defines the single-file XML application format that keeps configuration and scripts in one document while producing the same validated CLI as separate files.

## Requirements

### Requirement: Entry point and extension
An XML application SHALL use the `.decli.xml` extension. A path with that extension SHALL be routed to the XML application loader instead of being rejected as an unsupported configuration format.

#### Scenario: XML application selected
- **WHEN** the user passes a file ending with `.decli.xml`
- **THEN** the XML loader parses it as a single-file application

#### Scenario: Plain XML is not a configuration
- **WHEN** a configuration path ends with `.xml` but not `.decli.xml`
- **THEN** the configuration loader rejects it as unsupported

### Requirement: Document structure
An XML application SHALL have a `<decli>` root containing exactly one `<config lang="...">` element and zero or more `<script lang="..." id="...">` elements. Configuration and script bodies SHALL be CDATA sections.

#### Scenario: Valid single file
- **WHEN** a document contains one config and one script with an id
- **THEN** the file is accepted and yields a CLI specification plus a named script module

#### Scenario: Missing config
- **WHEN** the root has no `<config>` element
- **THEN** loading fails with a specification error and exit code `2`

#### Scenario: Duplicate config
- **WHEN** the root contains two `<config>` elements
- **THEN** loading fails with exit code `2` rather than choosing one

### Requirement: Configuration language
The `lang` attribute on `<config>` SHALL select `json`, `toml` or `yaml`. The body SHALL be parsed with that syntax and then validated by the same configuration schema as a standalone file.

#### Scenario: TOML config body
- **WHEN** `<config lang="toml">` contains a valid TOML configuration
- **THEN** the resulting specification matches the equivalent TOML file

#### Scenario: Unsupported language
- **WHEN** `<config lang="xml">` is used
- **THEN** loading fails with exit code `2` and lists the supported languages

### Requirement: Script collection
Each `<script>` SHALL declare a unique `id` and a supported language (`ts` or `js`). Scripts SHALL be collected into modules that the configuration can reference, and SHALL be sealed before execution.

#### Scenario: Handler references script
- **WHEN** a command handler references the declared script id
- **THEN** the command resolves to that script's export

#### Scenario: Duplicate script id
- **WHEN** two scripts share an id
- **THEN** loading fails with exit code `2` before any handler runs

### Requirement: Complete documents only
The loader SHALL parse the whole XML document before producing a specification. Truncated files, unclosed tags and unterminated CDATA SHALL be rejected with a specification error (`2`), and no handler SHALL execute from a partially parsed document.

#### Scenario: Truncated file
- **WHEN** the document ends inside a script CDATA section
- **THEN** loading fails with exit code `2` and no command is registered

#### Scenario: Malformed XML
- **WHEN** tags are not properly nested
- **THEN** loading fails with exit code `2` and a parse error that includes the position

### Requirement: Equivalence with separate files
An XML application SHALL produce the same normalized CLI specification, scripts and validation outcome as the equivalent multi-file project.

#### Scenario: Same CLI from both layouts
- **WHEN** the same configuration and handler are expressed as separate files and as an XML single file
- **THEN** help output, binding and exit codes match
