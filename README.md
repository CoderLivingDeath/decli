# decli

Декларативный runtime для CLI на Bun: команды, аргументы, опции, валидаторы, хуки и хранилища описываются в конфиге, а бизнес-логика остаётся в TypeScript-обработчиках.

Конфиг можно писать на **JSON**, **TOML**, **YAML** или **TypeScript**, дробить через `$include` и валидировать до запуска.

> Статус: экспериментальный `0.1.0`. Нормативный формат — [`spec/spec.md`](./spec/spec.md). `decli build` поддерживает ESM/CJS, node/bun/deno/neutral, `embedSpec: true|false` и inline/external source maps.

## Возможности

- Конфиги в JSON, TOML, YAML и TS.
- Команды и вложенные команды, алиасы, скрытые и устаревшие команды.
- Аргументы и опции с типами `string`, `int`, `float`, `boolean`, `path`, `json`.
- `required`, `default`, `choices`, `variadic`, `repeatable`, `env`.
- Валидаторы значений аргументов/опций и валидаторы команд.
- Хуки `beforeParse`, `afterParse`, `beforeRun`, `afterRun`, `help`, `log`, `onError`.
- Сниппеты `$include` с рекурсией, слиянием и защитой от циклов.
- XML SFC `.decli.xml`: конфиг и скрипты в одном файле.
- `--watch`, `--dry-run`, i18n help/errors (en/ru).
- Хранилища `config`, `env`, `log`, `temp`, `custom` с lifecycle-политиками.
- Сборка `decli build`: ESM/CJS, node/bun/deno/neutral, `embedSpec: true|false`, inline/external source maps, ассеты `text`/`json`/`file`/`dataurl`/`base64`, `legalComments`.
- Публичный API для встраивания в другие Bun-приложения.
- Streaming runtime: JSONL/CBOR/YAML, сборка команд из событий и ревизии; транспорты stdio, HTTP, SSE и WebSocket.
- Workflow engine: последовательные шаги из команд конфигов, состояние после каждого шага, resume; adaptive generation по результату предыдущего шага через HTTP-адаптер.
- CLI-валидатор конфигов и хранилищ.
- Registry на PostgreSQL: публикация, поиск, токены, RBAC-группы, OIDC, S3-хранилище, каналы `stable`/`beta`.
- Клиентские команды `pack`, `publish`, `login`, `search`, `install`, `update`, `list`, `uninstall`, `run`, `ui`.
- Server Web UI: каталог, публикация, видимость пакетов, скрытие версий, управление токенами/группами и audit log.
- Bun workspaces: `packages/schema`, `core`, `protocol`, `codecs`, `transports`, `streaming`, `sdk`, `ui-forms`, `workflow`, `generation`; `apps/client`, `client-web`, `registry`.

## Быстрый старт

Требуется [Bun](https://bun.sh/) 1.4+.

```bash
bun install
bun run cli spec/example.json --help
bun run cli spec/example.json greet World
bun run cli spec/example.json greet World --times 2 --shout

bun apps/client/src/bin/decli.ts build --config spec/example.json
node spec/dist/example-cli.bundle.js greet World
```

Минимальный конфиг:

```json
{
  "specVersion": 1,
  "name": "hello",
  "commands": {
    "greet": {
      "description": "Say hello",
      "handler": "./handlers/greet.ts#run",
      "args": [
        {
          "name": "name",
          "type": "string",
          "description": "Person to greet",
          "required": true
        }
      ]
    }
  }
}
```

```ts
// handlers/greet.ts
import type { RunContext } from "decli";

export function run(ctx: RunContext): void {
  process.stdout.write(`Hello ${String(ctx.namedArgs.name)}\n`);
}
```

Запуск:

```bash
bun apps/client/src/bin/decli.ts ./cli.json greet World
```

### Standalone executable

Собрать Windows `.exe`:

```bash
bun build apps/client/src/bin/decli.ts --compile --outfile decli.exe
```

Такой executable запускает конфиги и команды без установленного Bun. `decli build` внутри
скомпилированного `.exe` недоступен: для сборки бандлов нужен source checkout.

## Грамматика CLI

```bash
decli <config> <command> [args...] [options...]
```

- `<config>` — первый позиционный аргумент, путь относительно `cwd`.
- Формат определяется расширением: `.json`, `.toml`, `.yaml/.yml`, `.ts/.mts/.cts`, `.js/.mjs/.cjs`, `.decli.xml`.
- `--help`/`--version` **до** конфига относятся к раннеру, **после** — к описанному CLI.
- Глобальные флаги: `-h/--help`, `-V/--version`, `-v/--verbose`, `-q/--quiet`, `--dry-run`.
- `decli --watch <config> <command> ...` перезапускает команду при изменении конфига (JSON/TOML/YAML/XML).
- Язык help/ошибок: `DECLI_LANG` → `LC_ALL` → `LC_MESSAGES` → `LANG`; поддержаны `en` и `ru`.

## Платформа

Этап 02 реализован как вертикальный срез: подписанный пакет → registry → установка → запуск.

```bash
decli pack --config ./cli.json --key ./signing-key.json --out ./dist/infra-1.0.0.tar.gz
decli login http://127.0.0.1:8080 --token "$DECLI_ADMIN_TOKEN"
decli publish ./dist/infra-1.0.0.tar.gz
decli search infra
decli install infra@1.0.0
decli update infra --channel beta
decli run infra status
decli ui --port 7373
```

В репозитории вместо установленного `decli` используйте:

```bash
bun apps/client/src/bin/decli.ts pack --config ./cli.json --key ./signing-key.json
```

Server Web UI registry доступен на `http://127.0.0.1:8080/ui`: каталог, вход по токену, публикация архивов, смена `public`/`internal`, скрытие версий, управление токенами/группами и audit log. Подробности — в [README registry](./apps/registry/README.md) и [инструкции по развёртыванию](./deploy/README.md).

Локальный клиентский интерфейс запускается командой `decli ui` на `http://127.0.0.1:7373`. Сервер слушает только loopback, раздаёт проверенную UI-сборку из `DECLI_HOME/ui` (или `--ui-source`) и защищает `/api/v1` сессионным токеном; `decli install` заранее кеширует совместимую сборку из `--ui-source` / `DECLI_UI_SOURCE`, чтобы первый запуск работал офлайн; интерфейс показывает каталог, устанавливает пакеты и запускает команды через формы из спецификации.

## Workflow

Workflow — отдельный JSON/TOML/YAML/TS-документ, шаги которого вызывают команды существующих конфигов:

```json
{
  "specVersion": 1,
  "name": "release",
  "config": "./cli.json",
  "steps": [
    { "id": "inspect", "command": "status" },
    { "id": "verify", "command": "check", "args": { "target": "${steps.inspect.stdout}" } }
  ]
}
```

```bash
bun apps/client/src/bin/decli.ts workflow run ./workflow.json
bun apps/client/src/bin/decli.ts workflow resume ./workflow.json [--run <id>]
```

Шаги выполняются строго по порядку; состояние пишется после каждого шага в application-data каталог (`decli/workflows`), а не в проект. `resume` продолжает прерванный запуск с первого незавершённого шага. Коды выхода: `0` — все шаги выполнены, `1` — шаг или generation завершились ошибкой, `2` — неверный workflow, состояние или блок `generation`.

Документ с блоком `generation` становится адаптивным: после каждого успешного шага клиент спрашивает генератор о следующем шаге и выполняет предложенное локально после обычной проверки. Настройка, контракт запроса/ответа, токен и лимиты описаны в [командах](./docs/commands.md#adaptive-generation); `resume` для адаптивного документа не поддерживается.

## Документация

- [Команды](./docs/commands.md) — runtime, platform, build, registry, UI и разработка.
- [Конфигурация](./docs/configuration.md) — команды, аргументы, опции, валидаторы, хуки, `$include`.
- [Хранилища](./docs/storages.md) — типы, пути, lifecycle, валидация и API `ctx.storages`.
- [Сборка](./docs/build.md) — `decli build`, ограничения и запуск бандла.
- [Публичный API](./docs/api.md) — `runCli`, `runProgram`, `runEmbedded`, `loadConfig`, `validateConfig`, `buildBundle`.
- [Разработка](./docs/development.md) — структура workspace, тесты и проверки.
- [Дорожная карта платформы](./docs/roadmap.md) — этапы, MVP, критерии завершения.
- [Целевая архитектура](./docs/platform-architecture.md) — компоненты, раскладка и перенос в workspace.
- [Архитектурные решения](./docs/adr/README.md) — ADR по форматам, ревизиям, протоколу и UI.
- [Развёртывание registry](./deploy/README.md) — Docker Compose, smoke, обновление и откат.
- [Server Web UI и API registry](./apps/registry/README.md) — `/ui`, `/v1`, токены и миграции.
- [Клиент registry](./docs/registry-client.md) — `pack`, `publish`, `login`, `search`, `install`, `update`, `run`.
- [Нормативная спецификация](./spec/spec.md) — формат `specVersion: 1`.
- [JSON Schema](./spec/schema.json) — схема уже раскрытого конфига.
- [Архитектурные заметки](./docs/architecture.md) — план/устройство runtime.

## Примеры

В [`examples/`](./examples) два самостоятельных проекта:

```bash
bun run cli examples/tasks/cli.json add "Write docs" docs -p 1
bun run cli examples/tasks/cli.json list
bun run cli examples/tasks/cli.json export

bun run cli examples/project-management/cli.json add "Website" web -o alice
bun run cli examples/project-management/cli.json list

bun apps/client/src/bin/decli.ts build --config examples/bundle/cli.json
node examples/bundle/dist/hello-bundle.js greet World --shout
```

Они показывают `$include`, валидаторы значений и команд, а также хранилища `config`, `log`, `temp` и `custom`. Данные лежат в `examples/*/storages/`, а не в `cwd`.

## Проверки

```bash
bun run check
bun x tsc --noEmit
bun test tests
bun test apps/registry/tests
bun run validate:examples
bun run validate --storages examples/tasks/cli.json examples/project-management/cli.json
```

Тесты `apps/registry/tests` без `DATABASE_URL` пропускают PostgreSQL-интеграцию; unit/web-тесты проходят без БД.

`make`-таргеты дублируют основные команды:

```bash
make typecheck
make test
make validate
make examples
make build
make clean
make clean-logs
```

## Структура

```
packages/
├── schema/       # @decli/schema: загрузка форматов, $include, Zod-схема, XML SFC
├── core/         # @decli/core: runtime, storage, build, публичный API
├── protocol/     # @decli/protocol: конверт событий, handshake, sequence/replay
├── codecs/       # @decli/codecs: JSONL, CBOR, YAML
├── transports/   # @decli/transports: stdio, HTTP, SSE, WebSocket
├── streaming/    # @decli/streaming: assembler, реестр команд, ревизии
├── sdk/          # @decli/sdk: дескрипторы команд и маппинг значений в argv
├── ui-forms/     # @decli/ui-forms: формы из дескрипторов
├── workflow/     # @decli/workflow: workflow-документ, исполнение и состояние
└── generation/   # @decli/generation: adaptive contracts, HTTP-адаптер, next-step

apps/
├── client/       # @decli/client: process entrypoint и platform-команды
├── client-web/   # @decli/client-web: исходники статической UI-сборки
└── registry/     # registry service и server web UI

spec/             # нормативная спека, JSON Schema и эталонные примеры
docs/             # пользовательская документация и архитектурные заметки
examples/         # tasks и project-management
tests/            # unit/integration тесты
```

## Ограничения

- `decli build` поддерживает ESM/CJS, `platform: "node" | "bun" | "deno" | "neutral"`, `embedSpec: true|false`, inline/external source maps, ассеты `text`/`json`/`file`/`dataurl`/`base64` и `legalComments`. `file`-ассеты и external maps добавляют файлы рядом с бандлом; storages остаются внешними.
- В бандл попадают runtime и используемые обработчики; storages и их данные остаются внешними.
- Валидаторы и обработчики имеют полные права процесса; полноценный OS-sandbox не входит. Sandbox остаётся отдельной будущей задачей.
- `decli ui` поднимает loopback-сервер, раздаёт UI-сборку и отдаёт API v1: каталог, дескрипторы команд, install и запуск команд дочерним процессом с выводом и exit code как у `decli run`.
- Нет разрешения зависимостей между пакетами и политик автообновления; каналы релизов `stable`/`beta` есть.
- Adaptive generation поддерживает один сгенерированный шаг за раз и только HTTP-адаптер; adaptive resume, provider-адаптеры и мультиагентная оркестрация отложены.
- `deploy/` публикует registry на loopback; внешний reverse proxy/TLS (Caddy и т.п.) настраивается отдельно и в репозиторий не входит.
- `spec/schema.json` описывает уже раскрытый конфиг: файлы с `$include` проверяйте через `bun run validate`.
