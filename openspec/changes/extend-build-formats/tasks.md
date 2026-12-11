# Tasks

## 1. Output formats and platforms

- [x] 1.1 Accept `format: "cjs"` and require `.js`/`.cjs` output for it; keep `.js`/`.mjs` for ESM.
- [x] 1.2 Accept `platform: "deno"` and `"neutral"`; map both to a node-compatible ESM target.
- [x] 1.3 Generate an async entry wrapper that works in both ESM and CJS.

## 2. Runtime spec and source maps

- [x] 2.1 Support `embedSpec: false` by loading and validating the spec at runtime relative to the bundle.
- [x] 2.2 Emit a linked external source map for `sourcemap: "external"` and keep inline maps unchanged.

## 3. Assets and legal comments

- [x] 3.1 Support the `file` asset loader through Bun's native loader.
- [x] 3.2 Support `dataurl` and `base64` through a build plugin with MIME detection.
- [x] 3.3 Support `legalComments: "inline"` and `"eof"`; strip `/*! ... */` for `none`.

## 4. Tests and docs

- [x] 4.1 Add build-and-run tests for CJS, deno/neutral, `embedSpec: false`, file and data URL assets, external source maps and legal comments.
- [x] 4.2 Add a test that an incompatible format/extension pair still fails with exit code `2`.
- [x] 4.3 Update `docs/build.md` and `spec/spec.md` §11.
- [x] 4.4 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`.

## Criterion coverage

| Criterion | Tasks |
|---|---|
| Every extension builds and runs | 1.1, 1.2, 2.1, 2.2, 3.1, 3.2, 3.3, 4.1 |
| Unsupported option still exits `2` | 1.1, 4.2 |
| ESM MVP is not broken | 1.3, 4.1, 4.4 |
