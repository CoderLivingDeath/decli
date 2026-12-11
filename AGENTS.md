# AGENTS.md

`decli` is a Bun-only TypeScript runtime for declarative CLIs: a JSON/TOML/YAML/TS config describes commands, args, options, and hooks; handlers are TS functions referenced relative to the config file.

`spec/spec.md` is the normative format spec (Russian). `docs/architecture.md` is a design plan, not an as-built description.

Platform plans live in `docs/roadmap.md` and `docs/platform-architecture.md`; decisions are recorded in `docs/adr/`. OpenSpec specs in `openspec/specs/` are the source of truth for platform behaviour.

## Commands

- Install: `bun install`
- All tests: `bun test tests` (or `make test`)
- One test file: `bun test tests/runtime/run.test.ts`
- One test by name: `bun test tests/runtime/run.test.ts -t "renders top-level help"`
- Typecheck: `bun x tsc --noEmit` (or `make typecheck`)
- Validate configs: `bun packages/core/src/validate.ts <files...> [--json]`
- Validate declared storages (read-only): `bun packages/core/src/validate.ts --storages <files...> [--json]`
- Validate the four reference examples: `bun run validate:examples`
- Validate spec + both example projects: `make validate`
- Run a CLI: `bun run cli <config> <command> [args]` or `bun apps/client/src/bin/decli.ts <config> <command> [args]`
- Build a bundle: `bun apps/client/src/bin/decli.ts build --config <config> [--no-minify] [--sourcemap]`
- Run the registry: `bun apps/registry/src/server.ts` (requires `DATABASE_URL` and `DECLI_ADMIN_TOKEN`)
- Migrate the registry: `bun apps/registry/src/migrate.ts`
- Deploy the registry stack: `cd deploy && cp .env.example .env && docker compose up -d`
- Pack a package: `bun apps/client/src/bin/decli.ts pack --config <config> --key <key.json> --out <archive>`
- Publish/install/run: `bun apps/client/src/bin/decli.ts publish|install|run ...` (see `docs/registry-client.md`)

`bun run validate` with no file arguments only prints usage and exits `2`; the package script does not include default files. `bun run validate:examples` covers only `spec/example.*`, not `examples/`.

## Layout

- `packages/schema/src/schema.ts` — Zod schema plus reserved names/flags and pattern constants. `strictObject` means unknown fields are load errors.
- `packages/schema/src/formats.ts` — extension-based loader plus `$include` expansion. TS/JS configs are imported directly by Bun and must use a default export or a named `config` export.
- `packages/core/src/runtime/run.ts` — `runProgram()` implements `decli <config> ...`; `runCli()` loads, binds, runs hooks/validators/handler and returns an exit code. Neither calls `process.exit()`.
- `packages/core/src/runtime/validators.ts` — value validators for args/options and command-level `validate`.
- `packages/core/src/storage/` — storage schema adapters, path resolver, registry, lifecycle, and validation (`ctx.storages`).
- `packages/core/src/build/` — `decli build`, reference collection, virtual entry, `Bun.build`; `runEmbedded` executes bundles.
- `packages/core/src/runtime/` also contains argv parsing, coercion, hooks, help rendering, logging, and handler resolution.
- `apps/client/src/bin/decli.ts` — process entrypoint (`process.exitCode = await runProgram(...)`).
- `packages/core/src/index.ts` — public API (`runCli`, `runProgram`, `loadConfig`, `validateConfig`, types). The root `decli` package re-exports it for self-imports.
- `tests/` — `schema`/`formats` unit tests plus `runtime/` integration tests. Runtime fixtures live in `tests/fixtures/runtime/`; integration tests use in-memory sinks, while CLI tests spawn `process.execPath`.
- `examples/` — independent mini-projects using `$include`, value validators, and storages. Data/logs live in each example's `storages/` directory (`base: "config"`), not in the launch cwd.
- `docs/commands.md` — runtime, platform, build, registry and development command reference.
- `docs/roadmap.md`, `docs/platform-architecture.md`, `docs/adr/` — platform plan, target architecture and decisions. `openspec/` holds changes and the main specs.
- `apps/registry/` — registry service (`Bun.serve`, `Bun.SQL`, `Bun.Archive`), server-rendered web UI (`app.ts`, `web.ts`), migrations, smoke script and tests. `deploy/` — Docker Compose stack and operator guide.
- `apps/client/src/platform/` — client commands (`pack`, `publish`, `login`, `search`, `install`, `run`), local store and registry client. `tests/platform/` covers them.

## Non-obvious behavior

- The config path is the first positional argument. There is no `--config` flag, despite examples in `spec/spec.md` older sections. The header in `spec/example.config.ts` claiming a separate `tsx --config` launcher is stale: Bun imports TS configs directly.
- Handler/`validate` refs (`./handler.ts#export`) resolve relative to the config's directory. Values of `type: "path"` resolve relative to `cwd` (normally `process.cwd()`), not the config directory.
- Inline handler/validate functions are valid only in TS configs. JSON/TOML/YAML must use `./file.ts#export` strings.
- `--help`/`--version` before the config path belong to the runner; after it they belong to the described CLI.
- Exit codes: usage/spec/validation errors `2`, handler throws `1`, handler numeric return clamped to `0..255`.
- `packages/core/src/validate.ts` only loads and schema-validates configs. It does **not** check that handler/validator files/exports exist; the runtime resolves those and reports a spec error (`2`).
- `args[].validate` and `options[].validate` run after bind, args first then options, in declaration order. They receive the coerced value and `Context`; variadic/repeatable values arrive as arrays; absent optional values are skipped. A returned string or any thrown error becomes a `UsageError` (`2`).
- `$include` embeds a fragment from another file at any value position. The directive object must contain only `$include`; paths resolve relative to the file containing the directive; multiple targets merge objects (shallow, duplicate keys are errors) or concatenate arrays; array-valued includes are spliced when used as array elements; cycles are load errors. Includes are expanded before schema validation, so `spec/schema.json` only describes the resolved config. `handler`/`validate` refs inside snippets still resolve from the top-level config directory.
- `storages` are created/validated by `StorageRegistry` in `packages/core/src/storage/registry.ts`. `base` selects `app` (`RunOptions.appDir`, default config dir), `cwd`, `config`, or `temp` (`RunOptions.tempDir`, default `os.tmpdir()/decli`). Paths must stay inside the base. `create` controls `onLoad`/`onRun`/`onAccess`; cleanup runs after `onError` and never overrides the exit code.
- `log` storages append rather than truncate. The examples set `cleanup: "never"` so logs survive runs; `make clean` preserves logs and `make clean-logs` removes them.
- Storage validation errors before the handler are `SpecError` (`2`); storage I/O inside a handler surfaces as a runtime failure (`1`). `--storages` validates existing files without creating missing ones.
- `decli build` supports ESM/CJS, `platform: "node" | "bun" | "deno" | "neutral"`, `embedSpec: true|false`, inline/linked sourcemaps, `text`/`json`/`file`/`dataurl`/`base64` assets, `bundle.include` and `legalComments`. `deno`/`neutral` build as node-compatible ESM; `file` assets and external maps add files next to the bundle. Storages stay external runtime files.

## Platform roadmap

Platform work follows `docs/roadmap.md`. OpenSpec specs in `openspec/specs/` are the source of truth for platform behaviour. Roadmap edits — removing, merging or reordering a stage, or changing its exit criteria — go through an OpenSpec change, per the `platform/delivery` capability.

## Conventions

- ESM, strict TypeScript, `noUncheckedIndexedAccess`; imports are extensionless and resolve via `moduleResolution: "bundler"`.
- Tests use `bun:test`; no network or external services, except registry integration tests, which may use a local PostgreSQL instance. Storage-layer unit tests must run without a database.
- Source comments and spec/docs are Russian; match that style when editing them.
- Config-format changes must be synchronized across `packages/schema/src/schema.ts`, `spec/schema.json`, `spec/spec.md`, `spec/config-types.ts`, and all four `spec/example.*` files. Tests assert JSON/TOML/YAML equivalence.
