# cli/bundling Specification

## Purpose

Defines how DeclI packages a configuration and its handlers into one self-contained executable module that runs without the original configuration files.

## Requirements

### Requirement: Single-file ESM output
`decli build` SHALL produce exactly one ESM output file whose extension matches the selected format (`.js` or `.mjs`). The build SHALL print the output path and the raw and gzip sizes.

#### Scenario: Build creates one file
- **WHEN** the user runs `decli build --config ./cli.json`
- **THEN** one `.js` or `.mjs` file is created and no additional chunk files are emitted

#### Scenario: Wrong extension is rejected
- **WHEN** the configured output ends with `.cjs` for an ESM build
- **THEN** the build fails with a specification error before writing output

### Requirement: Embedded specification and handlers
A bundle SHALL embed the resolved configuration and the handlers and validators it references. Running the bundle SHALL use the grammar `mycli <command> [args...]` without a configuration path.

#### Scenario: Bundle runs without sources
- **WHEN** the bundle is copied to a directory without the original configuration and handlers
- **THEN** its commands still execute with the same help, binding and exit codes

#### Scenario: Bundle grammar has no config path
- **WHEN** the user runs the bundle with a command name as the first positional argument
- **THEN** that token is resolved as a command, not as a configuration path

### Requirement: Supported build options
The build SHALL support `platform: "node" | "bun"`, `embedSpec: true`, minification, inline sourcemaps, `text` and `json` asset loaders, `bundle.include`, `external`, `define`, `target` and `legalComments: "none"`. Defaults SHALL be ESM, Node platform, minification enabled and no sourcemap.

#### Scenario: Included module is bundled
- **WHEN** a module is listed in `bundle.include` and imported by a handler
- **THEN** it is present in the single output file

#### Scenario: Text asset loads
- **WHEN** an extension is mapped to the `text` loader and imported
- **THEN** the bundle embeds the file contents as a string

### Requirement: Rejected build configurations
The build SHALL reject CJS format, `deno` and `neutral` platforms, `embedSpec: false`, external sourcemaps, `legalComments` other than `none`, and `dataurl`, `base64` or `file` asset loaders with a specification error and exit code `2`.

#### Scenario: CJS is rejected
- **WHEN** the configuration selects `format: "cjs"`
- **THEN** the build stops with a specification error and writes no output

#### Scenario: External sourcemap is rejected
- **WHEN** the configuration selects `sourcemap: "external"`
- **THEN** the build fails because single-file mode cannot emit a second file

### Requirement: Storage files stay external
A bundle SHALL NOT embed storage file contents and SHALL NOT freeze resolved storage locations. Storages declared by the configuration SHALL be resolved at runtime using the same base rules as the unbundled runtime.

#### Scenario: Storage data is not bundled
- **WHEN** a configuration declares a `config` storage with existing data
- **THEN** the bundle reads that data at run time and does not contain a copy of it

#### Scenario: Relative base works from bundle
- **WHEN** a bundled CLI declares a storage with `base: "config"`
- **THEN** the path resolves relative to the bundle file's directory, matching the unbundled `config` base rule
