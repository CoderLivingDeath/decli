export const LOCALES = ["en", "ru"] as const;

export type Locale = (typeof LOCALES)[number];

const en = {
  runnerTagline: "Run a CLI defined by a decli configuration.",
  configFormats: "Config formats: .json, .toml, .yaml/.yml, .ts/.js",
  usageLabel: "Usage",
  commandsLabel: "Commands",
  argumentsLabel: "Arguments",
  optionsLabel: "Options",
  examplesLabel: "Examples",
  aliasesLabel: "Aliases",
  deprecatedLabel: "Deprecated",
  commandLabel: "Command",
  showHelp: "Show help",
  showThisHelp: "Show this help",
  showVersion: "Show version",
  verboseOutput: "Verbose output",
  quietOutput: "Suppress info logs",
  dryRunOutput: "Show the resolved command and values without running the handler",
  watchOutput: "Restart the command when the config changes",
  noteDefault: "default: %s",
  noteOneOf: "one of %s",
  noteEnv: "env: %s",
  noteRequired: "required",
  noteVariadic: "variadic",
  noteSecret: "secret",
  noteRepeatable: "repeatable",
  errorLabel: "error",
  storageCleanupFailed: "warning: storage cleanup failed: %s",
  watchStart: "watching %s for changes (Ctrl+C to stop)",
  watchRestart: "restarting %s",
  watchError: "watch error: %s",
  unknownOption: "unknown option '%s'",
  optionRequiresValue: "option %s requires a value",
  optionNoValue: "option %s does not take a value",
  optionCannotBeNegated: "option %s cannot be negated",
  missingCommand: "missing command",
  missingSubcommand: 'missing subcommand for "%s"',
  unknownCommand: 'unknown command "%s"',
  unknownSubcommand: 'unknown subcommand "%s" for "%s"',
  missingRequiredArgument: "missing required argument %s",
  missingRequiredOption: "missing required option %s",
  unexpectedArgument: "unexpected argument '%s'",
  optionOnlyOnce: "option %s can be used only once",
  invalidValueExpected: 'invalid value for %s: expected %s, got "%s"',
  invalidValueChoice: "invalid value for %s: expected one of %s",
  invalidValueReason: "invalid value for %s: %s",
  invalidConfiguration: "invalid configuration:\n%s",
  invalidStorages: "invalid storages:\n%s",
  storageError: "storage error: %s",
  commandNoHandler: 'command "%s" has no handler',
  cannotLoadConfig: 'cannot load config "%s": %s',
  invalidHandlerRef: 'invalid handler reference "%s", expected "./path/file.ts#export"',
  handlerMustBeFunction: "handler must be a function or a module reference",
  cannotLoadHandler: "cannot load %s: %s",
  exportNotFound: 'export "%s" not found in %s',
  handlerNotBundled: 'handler "%s" is not bundled',
} as const;

export type MessageKey = keyof typeof en;

const ru: Record<MessageKey, string> = {
  runnerTagline: "Запуск CLI, описанного конфигурацией decli.",
  configFormats: "Форматы конфига: .json, .toml, .yaml/.yml, .ts/.js",
  usageLabel: "Использование",
  commandsLabel: "Команды",
  argumentsLabel: "Аргументы",
  optionsLabel: "Опции",
  examplesLabel: "Примеры",
  aliasesLabel: "Синонимы",
  deprecatedLabel: "Устарело",
  commandLabel: "Команда",
  showHelp: "Показать справку",
  showThisHelp: "Показать эту справку",
  showVersion: "Показать версию",
  verboseOutput: "Подробный вывод",
  quietOutput: "Подавить info-сообщения",
  dryRunOutput: "Показать разрешённую команду и значения без вызова обработчика",
  watchOutput: "Перезапускать команду при изменении конфига",
  noteDefault: "по умолчанию: %s",
  noteOneOf: "одно из %s",
  noteEnv: "env: %s",
  noteRequired: "обязательно",
  noteVariadic: "вариативно",
  noteSecret: "секрет",
  noteRepeatable: "повторяемо",
  errorLabel: "ошибка",
  storageCleanupFailed: "предупреждение: не удалось очистить storage: %s",
  watchStart: "слежу за %s (Ctrl+C — остановить)",
  watchRestart: "перезапуск %s",
  watchError: "ошибка watch: %s",
  unknownOption: "неизвестная опция '%s'",
  optionRequiresValue: "опция %s требует значение",
  optionNoValue: "опция %s не принимает значение",
  optionCannotBeNegated: "опцию %s нельзя отрицать",
  missingCommand: "не указана команда",
  missingSubcommand: 'не указана подкоманда для "%s"',
  unknownCommand: 'неизвестная команда "%s"',
  unknownSubcommand: 'неизвестная подкоманда "%s" для "%s"',
  missingRequiredArgument: "отсутствует обязательный аргумент %s",
  missingRequiredOption: "отсутствует обязательная опция %s",
  unexpectedArgument: "лишний аргумент '%s'",
  optionOnlyOnce: "опцию %s можно указать только один раз",
  invalidValueExpected: 'недопустимое значение для %s: ожидался %s, получено "%s"',
  invalidValueChoice: "недопустимое значение для %s: ожидалось одно из %s",
  invalidValueReason: "недопустимое значение для %s: %s",
  invalidConfiguration: "неверная конфигурация:\n%s",
  invalidStorages: "неверные хранилища:\n%s",
  storageError: "ошибка хранилища: %s",
  commandNoHandler: 'у команды "%s" нет обработчика',
  cannotLoadConfig: 'не удалось загрузить конфиг "%s": %s',
  invalidHandlerRef:
    'неверная ссылка на обработчик "%s", ожидалось "./path/file.ts#export"',
  handlerMustBeFunction: "обработчик должен быть функцией или ссылкой на модуль",
  cannotLoadHandler: "не удалось загрузить %s: %s",
  exportNotFound: 'экспорт "%s" не найден в %s',
  handlerNotBundled: 'обработчик "%s" не входит в бандл',
};

const catalog: Record<Locale, Record<MessageKey, string>> = { en, ru };

/**
 * Локаль берётся из DECLI_LANG, затем из системных переменных; по умолчанию en.
 */
export function resolveLocale(
  env: Record<string, string | undefined> = {},
  explicit?: Locale,
): Locale {
  if (explicit !== undefined) {
    return explicit;
  }

  const raw = env.DECLI_LANG ?? env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG ?? "";
  const primary = raw.toLowerCase().split(/[-_.]/)[0];

  return primary === "ru" ? "ru" : "en";
}

/** Подставляет аргументы в `%s`-шаблон сообщения. */
export function t(
  locale: Locale,
  key: MessageKey,
  ...args: ReadonlyArray<string | number>
): string {
  let index = 0;

  return catalog[locale][key].replace(/%s/g, () => String(args[index++] ?? ""));
}
