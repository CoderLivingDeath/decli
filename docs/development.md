# Разработка

## Требования

- [Bun](https://bun.sh/) 1.4+
- Node.js не требуется: runtime и тесты используют Bun.

```bash
bun install
```

## Команды

Полный справочник — [commands.md](./commands.md).

```bash
bun run cli <config> <command> [args...]
bun run check
bun x tsc --noEmit
bun test tests
bun test tests/runtime/run.test.ts
bun test tests/runtime/run.test.ts -t "renders top-level help"
bun test apps/registry/tests
bun run validate:examples
bun run validate --storages examples/tasks/cli.json
bun apps/registry/src/migrate.ts
bun apps/registry/src/server.ts
```

`make`-таргеты:

```bash
make install
make typecheck
make test
make validate
make examples
make build       # CONFIG по умолчанию spec/example.json
make clean       # данные/экспорт, логи сохраняются
make clean-logs  # удалить логи примеров
```

`bun run validate` без файлов печатает usage и завершается с кодом `2`; передавайте файлы явно или используйте `bun run validate:examples`.

`bun test apps/registry/tests` без `DATABASE_URL` пропускает PostgreSQL-интеграцию; unit/web-тесты проходят без БД. Для registry нужны `DATABASE_URL` и `DECLI_ADMIN_TOKEN`.

## Структура

```
packages/
├── schema/             # @decli/schema
│   └── src/
│       ├── schema.ts   # Zod-схема, константы, типы
│       ├── formats.ts  # JSON/TOML/YAML/TS + $include
│       ├── issues.ts   # нормализация ошибок схемы
│       └── index.ts    # публичный API схемы
├── core/               # @decli/core
    └── src/
        ├── runtime/
        │   ├── run.ts          # runProgram / runCli, resolvePath, lifecycle
        │   ├── parse.ts        # argv → raw
        │   ├── bind.ts         # coercion + required/choices/env/default
        │   ├── validators.ts   # value/command validators
        │   ├── hooks.ts        # жизненный цикл
        │   ├── handlers.ts     # резолв ./file.ts#export
        │   ├── context.ts      # Context / RunContext
        │   ├── logger.ts       # ctx.log, log-хуки, sinks
        │   ├── help.ts         # help/usage
        │   └── errors.ts       # UsageError/SpecError/RuntimeFailure
        ├── storage/
        │   ├── registry.ts     # реестр, preflight/create/cleanup
        │   ├── paths.ts        # app/cwd/config/temp
        │   ├── storages.ts     # config/env/log/temp/custom
        │   ├── content.ts      # чтение/запись/сериализация
        │   └── env.ts          # .env-парсер
        ├── build/
        │   ├── cli.ts          # decli build
        │   ├── build.ts        # buildBundle / Bun.build
        │   ├── config.ts       # bundle defaults + ограничения
        │   ├── collect.ts      # сбор handler-ссылок и include
        │   └── entry.ts        # virtual entry
        ├── validate.ts         # CLI-валидатор
        └── index.ts            # публичный API
├── sdk/                # @decli/sdk: дескрипторы и argv
└── ui-forms/           # @decli/ui-forms: формы из дескрипторов

apps/
├── client/             # @decli/client
│   └── src/
│       ├── bin/decli.ts  # process entrypoint
│       ├── platform/     # pack, publish, install, run
│       └── ui/           # decli ui: сервер, API v1, сессия, кэш сборки
├── client-web/         # @decli/client-web: React/Vite исходники UI
└── registry/           # @decli/registry
    ├── src/
    │   ├── app.ts        # HTTP router: /healthz, /readyz, /v1, /ui
    │   ├── web.ts        # server-rendered web UI
    │   └── ...           # catalog, publish, auth, db, migrations
    ├── migrations/       # SQL-миграции 001+, включая visibility/audit
    └── tests/            # unit, web и PostgreSQL integration
```

## Тесты

- `tests/schema.test.ts` — схема конфига, включая storages.
- `tests/formats.test.ts` — загрузчики, `$include`, примеры.
- `tests/includes.test.ts` — слияние, массивы, циклы, ошибки путей.
- `tests/runtime/run.test.ts` — help/version, argv, валидаторы, хуки, вложенные команды, логи.
- `tests/runtime/bin.test.ts` — запуск через `apps/client/src/bin/decli.ts`.
- `tests/storage.test.ts` — типы хранилищ, lifecycle, cleanup, пути, валидация.
- `tests/build.test.ts` — сборка, запуск бандла, TS inline-хендлеры, assets, include, ошибки.
- `tests/cli.test.ts` — `packages/core/src/validate.ts`, `--json`, `--storages`.
- `tests/platform/` — pack, publish/search/install/run, локальное SQLite-хранилище и registry-клиент.
- `tests/ui/` — `decli ui`: сервер и guard'ы, API, argv-паритет, кэш сборки, формы и клиентский API.
- `apps/registry/tests/unit.test.ts` — подписи, digest, манифест и токены без БД.
- `apps/registry/tests/web.test.ts` — HTML-рендеринг, экранирование, состояния версий.
- `apps/registry/tests/integration.test.ts` — PostgreSQL, публикация, visibility, hidden-версии, audit и HTTP/UI-маршруты.

Основные тесты не ходят в сеть и не требуют внешних сервисов. Временные каталоги создаются через `mkdtemp` и удаляются в `afterEach`. Интеграционные тесты registry требуют `DATABASE_URL` и без него пропускаются; unit/web-тесты БД не требуют.

## Полезные правила

- Не вызывайте `process.exit()` внутри runtime: возвращайте код.
- Handler/validator-ссылки резолвятся относительно каталога конфига.
- `type: "path"` резолвится относительно `cwd`.
- `$include` раскрывается до схемы; `spec/schema.json` описывает уже раскрытый конфиг.
- Storage-ошибки до handler → `SpecError` (`2`), внутри handler → runtime (`1`).
- `log`-хранилища append-only; не удаляйте их без явной политики cleanup.
- Меняя формат конфига, синхронизируйте `packages/schema/src/schema.ts`, `spec/schema.json`, `spec/spec.md`, `spec/config-types.ts` и `spec/example.*`.
- Комментарии и документация в проекте — на русском.

## Нормативная спека и реализация

`spec/spec.md` — нормативный формат. `docs/architecture.md` — план/заметки, не источник истины.

Известные ограничения текущей версии:

- `decli build` реализован как ESM single-file MVP: без CJS, `deno`/`neutral`, `embedSpec: false`, external sourcemap и loader `file`.
- Server Web UI реализован server-rendered в `apps/registry`; отдельных `apps/server-web` и `packages/ui-kit` пока нет.
- Client Web UI (`apps/client-web`) и `decli ui` реализованы; формы строятся через `packages/sdk` и `packages/ui-forms`.
- Streaming runtime реализован в `packages/protocol`, `packages/streaming`, `packages/codecs`, `packages/transports`; workflow engine и adaptive generation относятся к будущим этапам.
- Sandbox для обработчиков отсутствует.
- Ротация логов отсутствует.

## Проверка перед коммитом

```bash
bun x tsc --noEmit
bun test tests
bun run validate:examples
```
