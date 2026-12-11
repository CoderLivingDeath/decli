# Proposal

## Why

Stage 01 deferred i18n. Built-in help and runtime errors are English-only, and a Russian-speaking user has to read English text for a CLI whose own descriptions may already be Russian. The roadmap records i18n as a separate post-MVP change; this change implements the minimum English/Russian cut.

## What Changes

- Add a typed message catalog for English and Russian in the core runtime, with no new dependency.
- Resolve the locale explicitly per invocation: an explicit `locale` option, then `DECLI_LANG`, `LC_ALL`, `LC_MESSAGES` or `LANG`, matching the primary subtag; anything other than `ru` falls back to `en`.
- Translate built-in help: runner help, usage/commands/arguments/options/examples/aliases/deprecated labels, help-option descriptions and argument/option notes.
- Translate runtime messages produced by the runner, argument parser, binder, command resolution, handler-reference resolution and watch mode, including the `error:` and `Usage:` prefixes.
- Keep configuration-provided text (names, descriptions, examples, validator messages) and storage/schema diagnostics as authored or English.
- Thread the locale explicitly through the runtime instead of module-global state, so concurrent embedders do not share a language.

**MVP:** English and Russian for built-in help and runtime invocation errors, locale selection from the environment or an explicit option, tests and docs.

**Deferred:** more locales, a `--lang` flag, translating validator messages, storage and schema diagnostics, XML script errors, and full documentation localization.

**BREAKING:** none. English stays the default and its help/error text and format are unchanged.

## Capabilities

### New Capabilities

- `cli/i18n`: locale selection, translated help and errors, and the untranslated-content boundary.

### Modified Capabilities

None.

## Impact

- `packages/core/src/runtime/i18n.ts`: catalog, `resolveLocale` and `t`.
- `packages/core/src/runtime/{run,parse,bind,help,handlers,watch}.ts`: locale parameter and message lookup.
- `packages/core/src/index.ts`: public `Locale`, `LOCALES` and `resolveLocale`.
- `tests/runtime/i18n.test.ts`, `docs/commands.md`, `docs/roadmap.md`.
- No new dependency and no change to configuration formats.

**Out of scope:** translating user content, localizing documentation, and adding a language flag or per-command locale.
