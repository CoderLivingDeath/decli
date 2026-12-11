# Design

## Context

See `proposal.md` — Why. The runtime already builds all help text in `help.ts` and all usage/spec errors in `run.ts`, `parse.ts`, `bind.ts` and `handlers.ts`. `RunnerOptions` flows from `runProgram` into `runCli` and `runConfig`, and `WatchOptions` extends it, so a locale field can travel with every invocation.

## Goals / Non-Goals

**Goals:**

- A Russian user can read help and runtime errors without changing the CLI.
- English output and format stay exactly as before.
- No global mutable locale.
- No dependency and no config-format change.

**Non-Goals:**

- Translating descriptions, examples and messages authored in the config.
- Localizing storage, schema or XML script diagnostics.
- A CLI flag for language selection or per-command locales.
- Localizing this repository's documentation.

## Decisions

### D1. Locale resolution

`resolveLocale(env, explicit)` returns `explicit` when present. Otherwise it reads `DECLI_LANG`, then `LC_ALL`, `LC_MESSAGES`, `LANG`, takes the primary subtag (split on `-`, `_` or `.`), lowercases it, and returns `ru` only for `ru`; every other value, including an empty one, returns `en`.

Alternative: a `--lang` flag — rejected for the MVP; it reserves another global flag and the environment already carries the user's language.

### D2. Typed catalog, not runtime lookups by string

`i18n.ts` defines the English object first and types the Russian object as `Record<MessageKey, string>`, so a missing translation is a compile error. Messages use `%s` placeholders substituted left to right; the English strings are the current literals, which keeps output stable.

### D3. Explicit threading

`Locale` is part of `RunnerOptions`. `runProgram`, `runCli` and `runConfig` resolve it once and pass it to help rendering, `resolvePath`, `parseArguments`, `bindCommand`, `HandlerRegistry` and `reportFailure`. No module-level current locale exists, so two concurrent `runCli` calls with different locales cannot interfere.

### D4. Scope boundary

Translated: runner help; generated help labels and notes; error and usage prefixes; missing/unknown command and subcommand; option parse errors; missing required argument or option; unexpected argument; repeated option; invalid value and choices; invalid configuration/storages/storage wrapper; missing handler; invalid handler references and missing exports; watch start/restart/error messages; storage cleanup warning.

Not translated: `config.name`, descriptions, examples, aliases, defaults and choices content; validator return strings; storage implementation diagnostics; schema issue text; XML `xml_script_error` messages; build, registry, workflow and UI messages.

### D5. Help format invariant

Only labels and descriptions are replaced. Indentation, column widths, section order and the `Usage:` structure stay identical. The new `--dry-run` and watch rows come from their own changes; English output remains a superset of the previous text.

### D6. Tests

Tests run in-process with injected env and sinks. They cover locale selection from `DECLI_LANG` and `LANG`, explicit override, translated help and command notes, translated usage/spec errors, the English default and runner help.

## Risks / Trade-offs

- **Partial coverage looks inconsistent.** A Russian help text can still contain English config descriptions. That is deliberate: user content is not ours to translate, and it is documented.
- **Unknown locales silently fall back to English.** Adding a new language requires a catalog entry, not a fallback chain.
- **Explicit threading touches many signatures.** The alternative, global state, would race in embedders and tests; the extra parameters are compile-checked.
