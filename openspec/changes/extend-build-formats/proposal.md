# Proposal

## Why

`decli build` is still an ESM single-file MVP. The `bundle` schema already accepts CJS, `deno`/`neutral` platforms, `embedSpec: false`, `sourcemap: "external"`, `file`/`dataurl`/`base64` assets and `legalComments` other than `none`, but the build rejects every one of them. Users who need a CommonJS entry point, a Deno-compatible launcher, an external spec file, an unpacked binary asset or a linked source map have to bypass `decli build` entirely.

## What Changes

- Build CJS in addition to ESM; require `.cjs` or `.js` output for CJS and keep `.js`/`.mjs` for ESM.
- Accept `platform: "deno"` and `"neutral"`; both use a node-compatible ESM target because Bun exposes only `node`, `bun` and `browser`.
- Support `embedSpec: false`: keep handlers bundled, but load and validate the spec at runtime relative to the bundle file.
- Support `sourcemap: "external"` as a linked `.map` next to the bundle with a `sourceMappingURL` comment.
- Support `file`, `dataurl` and `base64` asset loaders. `file` copies the asset next to the bundle; `dataurl` and `base64` embed the encoded value.
- Support `legalComments: "inline"` and `"eof"`; `none` strips `/*! ... */` comments.
- Keep rejecting incompatible or unknown options with a specification error and exit code `2`.
- Cover each extension with a build-and-run test; keep the existing ESM MVP tests passing.

**MVP:** CJS, `deno`/`neutral`, `embedSpec: false`, external source maps, `file`/`dataurl`/`base64` assets, `inline`/`eof` legal comments, tests and docs.

**Deferred:** code splitting, multiple entry points, a real browser/neutral target for the runtime, bundler extraction into a separate package.

**BREAKING:** none. ESM stays the default, `embedSpec: true` stays the default, and unsupported configurations still fail with exit code `2`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/bundling`: output formats, platforms, runtime spec loading, source maps, asset loaders, legal comments and rejected configurations.

## Impact

- `packages/core/src/build/`: format-aware output validation, platform target mapping, runtime spec loading in the generated entry, asset plugins, source map and legal-comment post-processing.
- `tests/build.test.ts`: build-and-run coverage for every new format.
- `docs/build.md` and `spec/spec.md` §11: support matrix and limitations.
