# Пример: `pm` — управление проектами

CLI для учёта проектов: создание, список, карточка, смена статуса и удаление.
Показывает `$include`, валидаторы значений и команд, а также `config`- и `log`-хранилища.

## Структура

```
examples/project-management/
├── cli.json              # верхний уровень: storages, hooks, $include команд
├── commands/
│   ├── index.json        # карта команд из отдельных файлов
│   ├── add.json          # add: args, options, value validator, command validate
│   ├── list.json         # list: фильтры, option validator
│   ├── show.json         # show: id + value validator
│   ├── status.json       # status: id + choices
│   └── remove.json       # remove: id + value validator
├── handlers/
│   ├── common.ts         # доступ к config-хранилищу projects + модель Project
│   ├── validation.ts     # общие валидаторы значений
│   ├── add.ts            # add: запись в storage, проверка дубля
│   ├── list.ts           # list: чтение storage
│   ├── show.ts           # show: карточка проекта
│   ├── status.ts         # status: смена статуса
│   └── remove.ts         # remove: удаление
├── hooks/
│   └── errors.ts         # onError: подсказка к ошибке
└── storages/             # данные и логи, содержимое в .gitignore
    ├── .gitkeep
    ├── projects.json     # создаётся при первом запуске
    └── logs/pm.log       # создаётся log-хранилищем
```

Обработчики и `validate` в файлах команд указываются относительно каталога
**корневого** `cli.json`, а не файла `commands/*.json`.

## Запуск

Из этой папки:

```bash
bun run pm --help
bun run pm add "Website" web docs -o alice -p 1
bun run pm list
```

Из корня репозитория:

```bash
bun run cli examples/project-management/cli.json add "Website" web docs
bun run cli examples/project-management/cli.json list --all
```

Данные и логи лежат в `examples/project-management/storages/` рядом с конфигом,
независимо от текущей рабочей директории: у хранилищ указан `base: "config"`.

## Команды

### add

```bash
$ bun run pm add "Website" web docs -o alice -p 1
created #1: Website [planned]

$ bun run pm add "Mobile app" mobile -o bob
created #2: Mobile app [planned]

$ bun run pm add "Legacy CRM" -s archived
created #3: Legacy CRM [archived]
```

### list

```bash
$ bun run pm list
  #1  p1  planned  Website [web, docs]
  #2  p2  planned  Mobile app [mobile]
```

По умолчанию скрыты `done` и `archived`; `--all` показывает всё:

```bash
$ bun run pm list --all
  #1  p1  planned   Website [web, docs]
  #2  p2  planned   Mobile app [mobile]
  #3  p2  archived  Legacy CRM
```

Фильтры:

```bash
$ bun run pm list --status active
  #2  p2  active  Mobile app [mobile]

$ bun run pm list --tag web
  #1  p1  planned  Website [web, docs]
```

### show

```bash
$ bun run pm show 1
#1 Website
  status:      planned
  priority:    1
  owner:       alice
  tags:        web, docs
  description: -
  created:     2026-12-02T13:12:41.774Z
  updated:     2026-12-02T13:12:41.774Z
```

### status

```bash
$ bun run pm status 2 active
#2 Mobile app: planned -> active
```

Допустимые значения — `planned | active | done | archived`.

### remove

```bash
$ bun run pm remove 3
removed #3: Legacy CRM
```

## Ошибки

Несуществующий id — ошибка выполнения (`1`) и подсказка из `onError`-хука:

```bash
$ bun run pm status 99 active
error: project #99 not found — run "pm list --all" to see ids
$ echo $?
1
```

Ошибки использования и валидации (код `2`):

```bash
$ bun run pm add "Website"
error: a project with this name already exists

$ bun run pm status 1 started
error: invalid value for <value>: expected one of "planned", "active", "done", "archived"

$ bun run pm show 0
error: id must be a positive integer
Usage: pm show <id>

$ bun run pm list --tag "a b"
error: tag must not contain spaces
Usage: pm list [options]
```

## Хранилища

| Имя | Тип | Где | Когда |
|---|---|---|---|
| `projects` | `config` | `./storages/projects.json` | создаётся `onLoad` |
| `logs` | `log` | `./storages/logs/pm.log` (JSONL) | создаётся `onLoad`, `sink: true` |

`ctx.log(...)` дополнительно дублируется в `storages/logs/pm.log`, потому что
у log-хранилища включён `sink: true`. Лог открывается в append-режиме, имеет
`cleanup: "never"` и не удаляется между запусками. `make clean` сохраняет логи;
для явной очистки используйте `make clean-logs`.

## Что демонстрирует

| Возможность | Где |
|---|---|
| `$include` и разбиение команд по файлам | `cli.json` → `commands/index.json` |
| обязательный + вариадический аргумент | `add <name> [tags...]` |
| `choices` на аргументе | `status <id> <value>` |
| `choices` и `default` на опции | `--priority`, `--status` |
| boolean-опция | `list --all` |
| валидатор значения аргумента | `handlers/validation.ts#requiredText`, `positiveId` |
| валидатор значения опции | `handlers/validation.ts#tagValue` |
| валидатор команды | `handlers/add.ts#validate` — запрет дубля |
| `variables` | `nameMaxLength` |
| config-хранилище | `storages/projects.json` |
| log-хранилище + `ctx.log` sink | `storages/logs/pm.log` |
| `onError` с изменением сообщения | `hooks/errors.ts` |
| коды выхода `0/1/2` | успех / `status 99` / `status 1 started` |

## Проверка конфига

```bash
bun run validate examples/project-management/cli.json
bun run validate --storages examples/project-management/cli.json
```

`--storages` проверяет существующие файлы хранилищ и ничего не создаёт.
