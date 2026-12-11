# Spec Delta

## REMOVED Requirements

### Requirement: Single-file ESM output

**Reason:** CJS is now supported, and external source maps and `file` assets intentionally add files.

**Migration:** ESM remains the default; existing ESM configurations behave the same.

### Requirement: Rejected build configurations

**Reason:** CJS, deno/neutral, `embedSpec: false`, external source maps and additional asset loaders are now supported, so the old rejection list is obsolete.

**Migration:** Genuinely unsupported combinations (incompatible extension, unknown option, schema failure) remain specification errors; see "Build configuration validation".

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Supported build options

The build SHALL support ESM and CJS, `platform: "node" | "bun" | "deno" | "neutral"`, `embedSpec: true` and `false`, minification, inline and external sourcemaps, `text`, `json`, `file`, `dataurl` and `base64` asset loaders, `bundle.include`, `external`, `define`, `target` and `legalComments: "none" | "inline" | "eof"`. Defaults SHALL be ESM, Node platform, minification enabled, `embedSpec: true`, no sourcemap and `legalComments: "none"`.

#### Scenario: Included module is bundled

- **WHEN** a module is listed in `bundle.include` and imported by a handler
- **THEN** it is present in the output

#### Scenario: Text asset loads

- **WHEN** an extension is mapped to the `text` loader and imported
- **THEN** the bundle embeds the file contents as a string

