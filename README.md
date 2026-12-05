# decli

Декларативный runtime для CLI на Bun: команды, аргументы, опции, валидаторы, хуки и хранилища описываются в конфиге, а бизнес-логика остаётся в TypeScript-обработчиках.

Конфиг можно писать на **JSON**, **TOML**, **YAML** или **TypeScript**, дробить через `$include` и валидировать до запуска.

> Статус: экспериментальный `0.1.0`. Нормативный формат — [`spec/spec.md`](./spec/spec.md). `decli build` реализован для ESM single-file MVP.

## Возможности

- Конфиги в JSON, TOML, YAML и TS.
- Команды и вложенные команды, алиасы, скрытые и устаревшие команды.
- Аргументы и опции с типами `string`, `int`, `float`, `boolean`, `path`, `json`.
- `required`, `default`, `choices`, `variadic`, `repeatable`, `env`.
- Валидаторы значений аргументов/опций и валидаторы команд.
- Хуки `beforeParse`, `afterParse`, `beforeRun`, `afterRun`, `help`, `log`, `onError`.
- Сниппеты `$include` с рекурсией, слиянием и защитой от циклов.
- Хранилища `config`, `env`, `log`, `temp`, `custom` с lifecycle-политиками.
- Сборка `decli build` в один ESM-файл без исходного конфига.
- Публичный API для встраивания в другие Bun-приложения.
- CLI-валидатор конфигов и хранилищ.

## Быстрый старт

Требуется [Bun](https://bun.sh/) 1.4+.

```bash
bun install
bun run cli spec/example.json --help
bun run cli spec/example.json greet World
bun run cli spec/example.json greet World --times 2 --shout

bun src/bin/decli.ts build --config spec/example.json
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
bun src/bin/decli.ts ./cli.json greet World
```

### Standalone executable

Собрать Windows `.exe`:

```bash
bun build src/bin/decli.ts --compile --outfile decli.exe
```

Такой executable запускает конфиги и команды без установленного Bun. `decli build` внутри
скомпилированного `.exe` недоступен: для сборки бандлов нужен source checkout.

## Грамматика CLI

```bash
decli <config> <command> [args...] [options...]
```

- `<config>` — первый позиционный аргумент, путь относительно `cwd`.
- Формат определяется расширением: `.json`, `.toml`, `.yaml/.yml`, `.ts/.mts/.cts`, `.js/.mjs/.cjs`.
- `--help`/`--version` **до** конфига относятся к раннеру, **после** — к описанному CLI.
- Глобальные флаги: `-h/--help`, `-V/--version`, `-v/--verbose`, `-q/--quiet`.

## Документация

- [Конфигурация](./docs/configuration.md) — команды, аргументы, опции, валидаторы, хуки, `$include`.
- [Хранилища](./docs/storages.md) — типы, пути, lifecycle, валидация и API `ctx.storages`.
- [Сборка](./docs/build.md) — `decli build`, ограничения и запуск бандла.
- [Публичный API](./docs/api.md) — `runCli`, `runProgram`, `loadConfig`, `validateConfig`.
- [Разработка](./docs/development.md) — структура проекта, тесты и проверки.
- [Дорожная карта платформы](./docs/roadmap.md) — этапы, MVP, критерии завершения.
- [Целевая архитектура](./docs/platform-architecture.md) — компоненты, раскладка и перенос в workspace.
- [Архитектурные решения](./docs/adr/README.md) — ADR по форматам, ревизиям, протоколу и UI.
- [Развёртывание registry](./deploy/README.md) — Docker Compose, smoke, обновление и откат.
- [Клиент registry](./docs/registry-client.md) — `pack`, `publish`, `login`, `search`, `install`, `run`.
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

bun src/bin/decli.ts build --config examples/bundle/cli.json
node examples/bundle/dist/hello-bundle.js greet World --shout
```

Они показывают `$include`, валидаторы значений и команд, а также хранилища `config`, `log`, `temp` и `custom`. Данные лежат в `examples/*/storages/`, а не в `cwd`.

## Проверки

```bash
bun run check
bun x tsc --noEmit
bun test tests
bun run validate:examples
bun run validate --storages examples/tasks/cli.json examples/project-management/cli.json
```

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
src/
├── config/       # загрузка форматов, $include, Zod-схема
├── runtime/      # argv, bind, hooks, validators, help, logger, run
├── storage/      # registry, path resolver, config/env/log/temp/custom
├── build/        # decli build, reference collection, Bun.build
├── bin/decli.ts  # process entrypoint
├── validate.ts   # CLI-валидатор конфигов и хранилищ
└── index.ts      # публичный API

spec/             # нормативная спека, JSON Schema и эталонные примеры
docs/             # пользовательская документация и архитектурные заметки
examples/         # tasks и project-management
tests/            # unit/integration тесты
```

## Ограничения

- `decli build` поддерживает только ESM, `platform: "node" | "bun"`, `embedSpec: true`, ассеты `text`/`json` и single-file output. CJS, deno/neutral, `embedSpec: false`, `file`-loader и external sourcemaps пока не реализованы.
- В бандл попадают runtime и используемые обработчики; storages и их данные остаются внешними.
- Валидаторы и обработчики имеют полные права процесса; sandbox в v1 отсутствует.
- `spec/schema.json` описывает уже раскрытый конфиг: файлы с `$include` проверяйте через `bun run validate`.
