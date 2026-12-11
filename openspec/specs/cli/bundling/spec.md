# cli/bundling Specification

## Purpose

Defines how DeclI packages a configuration and its handlers into one self-contained executable module that runs without the original configuration files.

## Requirements

### Requirement: Embedded specification and handlers
A bundle SHALL embed the resolved configuration and the handlers and validators it references. Running the bundle SHALL use the grammar `mycli <command> [args...]` without a configuration path.

#### Scenario: Bundle runs without sources
- **WHEN** the bundle is copied to a directory without the original configuration and handlers
- **THEN** its commands still execute with the same help, binding and exit codes

#### Scenario: Bundle grammar has no config path
- **WHEN** the user runs the bundle with a command name as the first positional argument
- **THEN** that token is resolved as a command, not as a configuration path

### Requirement: Supported build options

The build SHALL support ESM and CJS, `platform: "node" | "bun" | "deno" | "neutral"`, `embedSpec: true` and `false`, minification, inline and external sourcemaps, `text`, `json`, `file`, `dataurl` and `base64` asset loaders, `bundle.include`, `external`, `define`, `target` and `legalComments: "none" | "inline" | "eof"`. Defaults SHALL be ESM, Node platform, minification enabled, `embedSpec: true`, no sourcemap and `legalComments: "none"`.

#### Scenario: Included module is bundled

- **WHEN** a module is listed in `bundle.include` and imported by a handler
- **THEN** it is present in the output

#### Scenario: Text asset loads

- **WHEN** an extension is mapped to the `text` loader and imported
- **THEN** the bundle embeds the file contents as a string

### Requirement: Storage files stay external
A bundle SHALL NOT embed storage file contents and SHALL NOT freeze resolved storage locations. Storages declared by the configuration SHALL be resolved at runtime using the same base rules as the unbundled runtime.

#### Scenario: Storage data is not bundled
- **WHEN** a configuration declares a `config` storage with existing data
- **THEN** the bundle reads that data at run time and does not contain a copy of it

#### Scenario: Relative base works from bundle
- **WHEN** a bundled CLI declares a storage with `base: "config"`
- **THEN** the path resolves relative to the bundle file's directory, matching the unbundled `config` base rule

### Requirement: ESM and CJS output

`decli build` SHALL produce one ESM or CJS entry file selected by `format`. ESM SHALL use a `.js` or `.mjs` extension; CJS SHALL use a `.js` or `.cjs` extension. The build SHALL print the output path and raw and gzip sizes.

#### Scenario: CJS bundle runs

- **WHEN** the configuration selects `format: "cjs"` and a `.cjs` output
- **THEN** the build creates that file and its commands run with the same help, binding and exit codes as ESM

#### Scenario: Incompatible extension is rejected

- **WHEN** the configuration selects `format: "cjs"` with a `.mjs` output
- **THEN** the build fails with a specification error and exit code `2` before writing output

### Requirement: Deno and neutral platforms

`decli build` SHALL accept `platform: "deno"` and `platform: "neutral"`. Because Bun has no separate targets for them, both SHALL build as node-compatible ESM.

#### Scenario: Deno and neutral builds run

- **WHEN** the configuration selects `platform: "deno"` or `"neutral"`
- **THEN** the build succeeds and the output runs with the same commands and exit codes

### Requirement: Runtime specification loading

With `embedSpec: false` the bundle SHALL NOT embed the specification. It SHALL load and validate the configuration at runtime relative to the bundle file, while the handlers and validators it references remain bundled.

#### Scenario: Config changes are visible

- **WHEN** the configuration file is changed after the build and the bundle runs
- **THEN** the bundle observes the new configuration

#### Scenario: Missing config fails

- **WHEN** the configuration file is absent at runtime
- **THEN** the bundle writes an error and exits with code `2`

### Requirement: External source maps

`sourcemap: "external"` SHALL emit a linked `.map` file next to the bundle and add a `//# sourceMappingURL` comment. `true` and `"inline"` SHALL keep the map inside the bundle.

#### Scenario: External map file

- **WHEN** the configuration selects `sourcemap: "external"`
- **THEN** the build creates `<output>.map` and the bundle references it

### Requirement: File and data URL assets

The build SHALL support `file`, `dataurl` and `base64` asset loaders in addition to `text` and `json`. `file` SHALL copy the asset next to the bundle and export its relative path; `dataurl` SHALL embed a data URL; `base64` SHALL embed a base64 string.

#### Scenario: File asset

- **WHEN** an extension maps to the `file` loader and is imported
- **THEN** the asset file is emitted next to the bundle and the bundle reads it at run time

#### Scenario: Data URL asset

- **WHEN** an extension maps to the `dataurl` loader and is imported
- **THEN** the bundle embeds a `data:` URL with the file's MIME type

### Requirement: Legal comments

The build SHALL support `legalComments: "none" | "inline" | "eof"`. `none` SHALL remove `/*! ... */` comments, `inline` SHALL keep them in place and `eof` SHALL move them to the end of the output file.

#### Scenario: Legal comment modes

- **WHEN** a handler contains a `/*! ... */` comment and each mode is built
- **THEN** `none` removes it, `inline` keeps it in place and `eof` places it at the end

### Requirement: Build configuration validation

The build SHALL reject an incompatible format and output extension, an unknown option or a configuration that fails the schema with a specification error and exit code `2`. It SHALL NOT silently ignore a value it cannot honour.

#### Scenario: Incompatible extension is rejected

- **WHEN** the configuration selects a format that does not match the output extension
- **THEN** the build stops with a specification error and writes no output

#### Scenario: Unknown option is rejected

- **WHEN** the configuration contains a value the build cannot honour
- **THEN** the build stops with a specification error and writes no output
