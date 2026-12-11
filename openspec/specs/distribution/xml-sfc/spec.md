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

### Requirement: XML document structure

An XML application SHALL contain exactly one `<decli>` root. The root SHALL contain exactly one `<config lang="json|toml|yaml">` followed by zero or more `<script id="..." lang="ts|js">` elements. Any other order or element count SHALL be rejected with a specification error and exit code `2`.

#### Scenario: Valid structure

- **WHEN** a document declares one config and one script
- **THEN** the document is accepted and its configuration and script are loaded

#### Scenario: Config after a script

- **WHEN** a `<script>` element appears before `<config>`
- **THEN** loading fails with a structure error naming the element and exit `2`

#### Scenario: Missing or duplicate config

- **WHEN** the root has no `<config>` or more than one
- **THEN** loading fails with exit `2` rather than choosing a config

### Requirement: XML lexical restrictions

Each `<config>` and `<script>` element SHALL carry exactly its declared attributes and one CDATA body. An XML declaration, comments and whitespace are allowed. Non-whitespace text outside CDATA, nested elements, child CDATA sections, empty bodies, extra attributes, namespaces, DOCTYPE, ENTITY, external references and other processing instructions SHALL be rejected with exit code `2`.

#### Scenario: Unknown attribute

- **WHEN** `<config>` declares an attribute other than `lang`
- **THEN** loading fails with exit `2` before any handler runs

#### Scenario: Namespace or DTD

- **WHEN** the document declares an `xmlns` attribute, a DOCTYPE or an ENTITY
- **THEN** loading fails as an unsupported construct and nothing is fetched or expanded

#### Scenario: Character data outside CDATA

- **WHEN** `<script>` contains non-whitespace text outside its CDATA section
- **THEN** loading fails instead of guessing whether the text is code

#### Scenario: Empty body

- **WHEN** `<config>` or `<script>` has no CDATA body
- **THEN** loading fails with exit `2`

### Requirement: Script reference syntax

A handler or validator in an XML configuration SHALL reference a script as the string `script:<id>#<export>`, where `id` matches `^[a-z][a-z0-9-]*$` and is unique within the document, and `export` matches `^[A-Za-z_$][A-Za-z0-9_$]*$`. Every reference SHALL resolve to a declared script and an export that exists before any handler executes. An unknown id, a missing export or a malformed reference SHALL fail loading with exit `2`.

#### Scenario: Handler resolves

- **WHEN** a command handler is `script:main#greet` and `<script id="main">` exports `greet`
- **THEN** the command resolves to that export at run time

#### Scenario: Malformed reference

- **WHEN** a handler is `script:Main#greet` or `script:main`
- **THEN** loading fails with exit `2` and names the reference

#### Scenario: Missing export

- **WHEN** a reference names an export the script does not provide
- **THEN** loading fails before the handler is registered

#### Scenario: Reference cannot be a path

- **WHEN** a handler is `./main.ts#greet` in an XML configuration
- **THEN** it is rejected as an unresolved script reference

### Requirement: Script module sealing

Each `<script>` SHALL become one virtual module keyed by its `id` and typed by `lang`. All scripts SHALL be registered before configuration references are resolved, and the registry SHALL be sealed before execution: a handler cannot replace, remove or shadow another script module. Imports inside a script SHALL resolve relative to the XML file's directory; a `script:` identifier SHALL NOT be a module specifier.

#### Scenario: Duplicate id

- **WHEN** two scripts declare the same `id`
- **THEN** loading fails with exit `2` before registration completes

#### Scenario: Sealed after registration

- **WHEN** a handler tries to register a module under an existing script id
- **THEN** the attempt fails and the declared module stays in effect

#### Scenario: Relative import inside a script

- **WHEN** a script imports `./util.ts`
- **THEN** the import resolves next to the XML file

#### Scenario: Script id used as an import

- **WHEN** one script imports `script:other`
- **THEN** module resolution fails; only the configuration may use that form

### Requirement: Document and body limits

The XML loader SHALL cap one document at 8 MiB and one CDATA body at 1 MiB. It SHALL parse and validate the whole document before producing a specification. A document over the cap, a truncated file, an unclosed tag or an unterminated CDATA SHALL fail with `xml_limit_exceeded` or `xml_parse_error` and exit `2`, and no command SHALL be registered from a partially parsed document.

#### Scenario: Document over the cap

- **WHEN** the file exceeds 8 MiB
- **THEN** loading fails before parsing and names the document limit

#### Scenario: Body over the cap

- **WHEN** one script body exceeds 1 MiB
- **THEN** loading fails and names the script element

#### Scenario: Unterminated CDATA

- **WHEN** the file ends inside a script CDATA section
- **THEN** loading fails with a parse error and no handler is registered

#### Scenario: Position in parse errors

- **WHEN** tags are not properly nested
- **THEN** the parse error includes a line and column

### Requirement: Base directory and includes

An XML configuration body SHALL be parsed with the declared syntax and SHALL support `$include` with paths resolved relative to the XML file's directory. Handler and validator references SHALL resolve from the same directory. Values of `type: "path"` and storages SHALL keep the runtime base-directory rules and SHALL NOT be re-based to the XML file.

#### Scenario: Include relative to the XML file

- **WHEN** the config body includes `./fragments/command.yaml`
- **THEN** the fragment is resolved next to the XML file

#### Scenario: Path value keeps runtime base

- **WHEN** a command option has `type: "path"` and the run starts from another directory
- **THEN** the value resolves against the run's `cwd`, not the XML directory

#### Scenario: Separate-file parity

- **WHEN** the same configuration and script are expressed as separate files and as one XML document
- **THEN** the normalized specification, help output, binding and exit codes match
