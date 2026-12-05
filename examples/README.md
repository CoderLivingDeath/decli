# Примеры CLI на decli

Два самостоятельных проекта: конфиг + обработчики + запуск через `bun run cli`.
Оба используют `$include`, валидаторы значений/команд и хранилища.

| Проект | CLI | Чему учит |
|---|---|---|
| [`tasks`](./tasks) | `tasks` | `$include`, аргументы, `variadic`, value/command validators, storages `config`/`log`/`temp`/`custom` |
| [`project-management`](./project-management) | `pm` | `$include`, `choices` на аргументах и опциях, value/command validators, storages `config`/`log` |
| [`bundle`](./bundle) | `hello-bundle` | `decli build`, ESM single-file, запуск без исходного конфига |

## Запуск

Каждый пример — отдельный мини-проект со своим `package.json`:

```bash
cd examples/tasks
bun run tasks --help

cd ../project-management
bun run pm --help
```

Из корня репозитория:

```bash
bun run cli examples/tasks/cli.json add "Write docs" docs -p 1
bun run cli examples/tasks/cli.json export
bun run cli examples/project-management/cli.json add "Website" web -o alice

bun apps/client/src/bin/decli.ts build --config examples/bundle/cli.json
node examples/bundle/dist/hello-bundle.js greet World
```

## Конфиги

Верхнеуровневые `cli.json` не содержат команды целиком: они подключают
`commands/index.json`, а тот — отдельные файлы команд через `$include`.

Обработчики и `validate` внутри подключённых файлов всё равно резолвятся
относительно каталога корневого `cli.json`.

`$schema` в этих файлах описывает уже раскрытый конфиг, поэтому IDE может ругаться
на `$include`. Для проверки используйте `bun run validate`.

## Данные и логи

У обоих примеров есть отдельная папка `storages/` рядом с `cli.json`:

- `tasks` → `storages/tasks.json`, `storages/tasks-export.json`,
  `storages/logs/tasks.log`
- `project-management` → `storages/projects.json`,
  `storages/logs/pm.log`

Пути заданы через `base: "config"`, поэтому данные не зависят от того, из какой
директории запущена команда. Содержимое `storages/` исключено из git; сама папка
отслеживается через `.gitkeep`.

Логи append-only и не удаляются при завершении команды. `make clean` очищает
данные/экспорт, но сохраняет логи; для удаления логов есть `make clean-logs`.

`tasks export` дополнительно использует временный каталог в системном temp;
он удаляется автоматически после запуска.

## Проверка

```bash
bun run validate --storages examples/tasks/cli.json examples/project-management/cli.json
```

`--storages` проверяет существующие файлы хранилищ и ничего не создаёт.
