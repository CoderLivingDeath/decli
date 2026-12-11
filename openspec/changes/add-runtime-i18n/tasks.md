# Tasks

## 1. Catalog and selection

- [x] 1.1 Add `i18n.ts` with typed English and Russian catalogs, `LOCALES`, `resolveLocale` and `t`.
- [x] 1.2 Resolve the locale from `DECLI_LANG`, `LC_ALL`, `LC_MESSAGES` or `LANG`, with an explicit option taking precedence and `en` as the fallback.
- [x] 1.3 Export `Locale`, `LOCALES` and `resolveLocale` from `packages/core/src/index.ts`.

## 2. Help and errors

- [x] 2.1 Translate runner help, help labels, global option rows and argument/option notes without changing the English format.
- [x] 2.2 Translate runner, parser, binder, command-resolution and handler-reference errors.
- [x] 2.3 Translate the `error:` and `Usage:` prefixes and the storage cleanup warning.
- [x] 2.4 Thread the locale through `runProgram`, `runCli`, `runConfig`, help rendering, parsing, binding, handler resolution and watch.

## 3. Tests and docs

- [x] 3.1 Test Russian help, command help and argument notes.
- [x] 3.2 Test Russian usage/spec errors and English as the default.
- [x] 3.3 Test `DECLI_LANG`, `LANG` with a region, explicit override and runner help.
- [x] 3.4 Document locale selection and the untranslated-content boundary; mark the deferred roadmap item as closed by this change.
- [x] 3.5 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`.

## Criterion coverage

| Acceptance criterion | Tasks |
|---|---|
| Minimum English and Russian help | 1.1, 1.3, 2.1, 3.1 |
| Minimum English and Russian errors | 1.1, 2.2, 2.3, 3.2 |
| Exit codes and help format unchanged | 1.1, 2.1, 3.3 |
| No new dependency | 1.1 |
