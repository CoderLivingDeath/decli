# Пример: `tasks`

Мини-трекер задач, описанный конфигом decli и набором TS-обработчиков.
Показывает `$include`, args/options, choices, variadic, валидаторы значений и команд,
а также хранилища `config`, `log`, `temp` и `custom`.

## Структура

```
examples/tasks/
├── cli.json              # верхний уровень: storages, hooks, $include команд
├── commands/
│   ├── index.json        # карта команд из отдельных файлов
│   ├── add.json          # add: args, options, value validator, command validate
│   ├── list.json         # list: boolean/string опции, option validator
│   ├── done.json         # done: int-аргумент, value validator
│   └── export.json       # export: temp staging + custom storage
├── handlers/
│   ├── common.ts         # доступ к config-хранилищу tasks + модель Task
│   ├── validation.ts     # общие валидаторы значений
│   ├── add.ts            # add: запись в storage, проверка дубля
│   ├── list.ts           # list: чтение storage
│   ├── done.ts           # done: изменение и сохранение
│   └── export.ts         # export: temp -> tasks-export.json
├── hooks/
│   └── errors.ts         # onError: подсказка к ошибке
└── storages/             # данные и логи, содержимое в .gitignore
    ├── .gitkeep
    ├── tasks.json        # создаётся при первом запуске
    ├── tasks-export.json # создаётся командой export
    └── logs/tasks.log    # создаётся log-хранилищем
```

Обработчики и `validate` в файлах команд по-прежнему указываются относительно
каталога **корневого** `cli.json`, а не файла `commands/*.json`.

## Запуск

Из этой папки:

```bash
bun run tasks --help
bun run tasks add "Write docs" docs -p 1
bun run tasks list
bun run tasks done 1
bun run tasks export
```

Из корня репозитория:

```bash
bun run cli examples/tasks/cli.json add "Write docs" docs -p 1
bun run cli examples/tasks/cli.json list --all
bun run cli examples/tasks/cli.json export
```

Данные и логи лежат в `examples/tasks/storages/` рядом с конфигом, независимо
от текущей рабочей директории: у хранилищ указан `base: "config"`.

## Команды

```bash
$ bun run tasks add "Write docs" docs -p 1
added #1: Write docs

$ bun run tasks add "Buy milk" home
added #2: Buy milk

$ bun run tasks list
  #1 p1 Write docs [docs]
  #2 p2 Buy milk [home]
```

```bash
$ bun run tasks done 2
done #2: Buy milk

$ bun run tasks list
  #1 p1 Write docs [docs]

$ bun run tasks list --all
  #1 p1 Write docs [docs]
  x #2 p2 Buy milk [home]
```

Фильтр по тегу:

```bash
$ bun run tasks list --tag docs
  #1 p1 Write docs [docs]
```

Экспорт через временное staging-хранилище:

```bash
$ bun run tasks export
exported 2 tasks to .../tasks-export.json
```

`scratch` создаётся в системном temp при обращении и удаляется после запуска;
итоговый `tasks-export.json` остаётся.

Ошибка выполнения + `onError`-хук:

```bash
$ bun run tasks done 99
error: task #99 not found — run "tasks list --all" to see ids
$ echo $?
1
```

Ошибки использования и валидации (код `2`):

```bash
$ bun run tasks add "Write docs"
error: a task with this title already exists

$ bun run tasks add
error: missing required argument <title>
Usage: tasks add <title> [tags...] [options]

$ bun run tasks done 0
error: id must be a positive integer
Usage: tasks done <id>

$ bun run tasks list --tag "a b"
error: tag must not contain spaces
Usage: tasks list [options]
```

## Хранилища

| Имя | Тип | Где | Когда |
|---|---|---|---|
| `tasks` | `config` | `./storages/tasks.json` | создаётся `onLoad` |
| `logs` | `log` | `./storages/logs/tasks.log` (JSONL) | создаётся `onLoad`, `sink: true` |
| `scratch` | `temp` | системный temp | `onAccess`, удаляется `always` |
| `exportFile` | `custom` | `./storages/tasks-export.json` | `onAccess` |

`ctx.log(...)` дополнительно дублируется в `storages/logs/tasks.log`, потому что
у log-хранилища включён `sink: true`. Лог открывается в append-режиме, имеет
`cleanup: "never"` и не удаляется между запусками. `make clean` сохраняет логи;
для явной очистки используйте `make clean-logs`.

## Что демонстрирует

| Возможность | Где |
|---|---|
| `$include` и разбиение команд по файлам | `cli.json` → `commands/index.json` |
| `args` с `required` и `variadic` | `add` |
| `options` с `choices`, `default`, short/long | `add --priority`, `list --all` |
| валидатор значения аргумента | `handlers/validation.ts#requiredText`, `positiveId` |
| валидатор значения опции | `handlers/validation.ts#tagValue` |
| валидатор команды | `handlers/add.ts#validate` — запрет дубля |
| `variables` | `titleMaxLength` |
| config-хранилище | `storages/tasks.json` |
| log-хранилище + `ctx.log` sink | `storages/logs/tasks.log` |
| temp-хранилище | `scratch` в `export` |
| custom-хранилище | `storages/tasks-export.json` |
| `onError` с изменением сообщения | `hooks/errors.ts` |
| коды выхода `0/1/2` | успех / `done 99` / `add` без аргумента |

## Проверка конфига

```bash
bun run validate examples/tasks/cli.json
bun run validate --storages examples/tasks/cli.json
```

`--storages` проверяет существующие файлы хранилищ и ничего не создаёт.
