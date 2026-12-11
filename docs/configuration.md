# Конфигурация decli

Нормативная спецификация формата — [`spec/spec.md`](../spec/spec.md). Этот документ — практическое руководство по текущей реализации.

## Верхний уровень

```json
{
  "$schema": "./spec/schema.json",
  "specVersion": 1,
  "name": "my-cli",
  "version": "1.2.3",
  "description": "What this CLI does",
  "variables": {
    "greeting": "Hello"
  },
  "storages": {},
  "commands": {},
  "hooks": []
}
```

| Поле | Обязательно | Описание |
|---|---|---|
| `specVersion` | да | Пока только `1` |
| `name` | да | `kebab-case`, имя CLI |
| `version` | нет | SemVer для `--version` |
| `description` | нет | Описание в `--help` |
| `variables` | нет | Константы для `ctx.variables` |
| `storages` | нет | Именованные хранилища, см. [storages.md](./storages.md) |
| `commands` | да | Минимум одна команда |
| `hooks` | нет | Хуки жизненного цикла |
| `bundle` | нет | Параметры сборки `decli build`, см. [build.md](./build.md) |

Неизвестные поля запрещены — опечатка в имени поля является ошибкой загрузки.

## Команды

Листовая команда содержит `handler`. Группа содержит `commands`.

```json
{
  "commands": {
    "greet": {
      "description": "Greet somebody",
      "handler": "./handlers/greet.ts#run",
      "aliases": ["hi"],
      "args": [],
      "options": [],
      "examples": ["my-cli greet World"],
      "hidden": false,
      "deprecated": "Use hello instead"
    },
    "db": {
      "description": "Database tools",
      "commands": {
        "migrate": {
          "description": "Run migrations",
          "handler": "./handlers/migrate.ts#run"
        }
      }
    }
  }
}
```

Правила:

- Ровно одно из `handler` / `commands`.
- У группы нет своих `args`, `options` и `validate`.
- Имена команд и алиасов уникальны внутри группы.
- `help` и `version` зарезервированы.
- `ctx.command` содержит полный путь через пробел: `"db migrate"`.
- Вложенность не ограничена.

## Аргументы

```json
{
  "name": "title",
  "type": "string",
  "description": "Task title",
  "required": true,
  "validate": "./handlers/validate.ts#title"
}
```

| Поле | Описание |
|---|---|
| `name` | `camelCase`, ключ в `ctx.namedArgs` |
| `type` | `string`, `int`, `float`, `boolean`, `path`, `json` |
| `description` | Обязательное описание |
| `required` | По умолчанию `false` |
| `default` | Нельзя вместе с `required: true` |
| `choices` | Допустимые значения |
| `variadic` | Только последний аргумент; значение — массив |
| `secret` | Пометка secret для help/логов |
| `validate` | Ссылка на валидатор значения |

Обязательные аргументы идут перед необязательными. `variadic` без значений даёт `[]`.

## Опции

```json
{
  "name": "priority",
  "short": "p",
  "long": "priority",
  "type": "int",
  "description": "Priority",
  "default": 2,
  "choices": [1, 2, 3]
}
```

| Поле | Описание |
|---|---|
| `name` | `camelCase`, ключ в `ctx.options` |
| `short` | Один символ без дефиса |
| `long` | `kebab-case` без дефисов |
| `type` | Те же типы, что у аргументов |
| `description` | Обязательное описание |
| `required` | Нельзя вместе с `default` |
| `default` | Значение при отсутствии CLI/env |
| `choices` | Допустимые значения |
| `repeatable` | Массив значений; нельзя для `boolean` |
| `env` | `UPPER_SNAKE_CASE` |
| `secret` | Пометка secret |
| `validate` | Ссылка на валидатор значения |

Нужен хотя бы один из `short` / `long`. Приоритет источников: **CLI > env > default**. Глобальные `-h`, `--help`, `-V`, `--version`, `-v`, `--verbose`, `-q`, `--quiet`, `--dry-run` зарезервированы.

## Валидаторы

Валидатор значения получает уже приведённое значение и `Context`:

```ts
import type { Context, JsonValue } from "decli";

export function validateTitle(
  value: JsonValue,
  ctx: Context,
): string | undefined {
  return typeof value === "string" && value.trim() !== ""
    ? undefined
    : "title must not be empty";
}
```

Валидатор команды получает `RunContext`:

```ts
import type { RunContext } from "decli";

export async function validate(ctx: RunContext): Promise<string | undefined> {
  return ctx.namedArgs.title === undefined ? "title is required" : undefined;
}
```

Порядок:

1. Разбор argv.
2. Приведение типов.
3. `required`, `choices`, `variadic`.
4. Валидаторы аргументов, затем опций — в порядке объявления.
5. Валидатор команды.
6. `handler`.

Возврат `undefined` — успех, строка — ошибка пользователя (код `2`), исключение — также ошибка валидации (`2`). Для `variadic`/`repeatable` валидатор получает массив. Отсутствующие необязательные значения пропускаются.

## Обработчики

```ts
import type { RunContext } from "decli";

export async function run(ctx: RunContext): Promise<void | number> {
  ctx.log("info", "working");
  return 0;
}
```

`handler` и `validate` задаются как `./path/file.ts#export`. Модуль резолвится относительно каталога корневого конфига. В TS-конфиге можно передать функцию напрямую.

Возврат числа задаёт код выхода `0..255`; `void` — `0`. Исключение — код `1`.

## Хуки

```json
{
  "hooks": [
    {
      "event": "onError",
      "handler": "./hooks/errors.ts#report",
      "priority": 10
    }
  ]
}
```

| Событие | Когда | Возврат |
|---|---|---|
| `beforeParse` | до разбора argv | `void` |
| `afterParse` | после разбора и валидации | `void` |
| `beforeRun` / `afterRun` | вокруг handler | `void` |
| `help` | запрошен `--help` | строка справки |
| `log` | вызов `ctx.log` | `false` — подавить |
| `onError` | необработанная ошибка | `{ message?, exitCode? }` |

Хуки сортируются по убыванию `priority`, затем по порядку объявления.

## Форматы и TypeScript

Расширение выбирает загрузчик:

| Расширение | Формат |
|---|---|
| `.json` | JSON |
| `.toml` | TOML |
| `.yaml`, `.yml` | YAML |
| `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs` | TypeScript/JavaScript |
| `.decli.xml` | XML single-file application (XML SFC) |

`.decli.xml` — один документ `<decli>` с телом конфига в CDATA и скриптами; ссылки на них имеют вид `script:<id>#<export>`. Обычный `.xml` не является конфигом.

TS/JS-конфиг должен экспортировать `default` или именованный `config`:

```ts
import { defineConfig } from "./config-types";

export default defineConfig({
  specVersion: 1,
  name: "my-cli",
  commands: {
    greet: {
      description: "Greet",
      handler: (ctx) => {
        process.stdout.write(`Hello ${String(ctx.namedArgs.name)}\n`);
      },
    },
  },
});
```

TS-конфиги импортируются Bun напрямую. Обработчики-функции допустимы только в TS/JS; JSON/TOML/YAML используют строковые ссылки.

## Сниппеты `$include`

Любой объект можно заменить содержимым другого файла:

```json
{
  "commands": {
    "$include": ["./commands/core.json", "./commands/extra.json"]
  }
}
```

Правила:

- `$include` — единственный ключ объекта.
- Пути только относительные, резолвятся от файла, содержащего директиву.
- Поддерживаются все форматы конфигов.
- Несколько путей: объекты сливаются поверхностно, массивы конкатенируются; дубли ключей — ошибка.
- Массивный результат внутри массива вставляет элементы, а не вложенный массив.
- Циклы — ошибка загрузки.
- Ссылки `handler`/`validate` внутри сниппетов всё равно резолвятся от корневого конфига.

## Коды выхода

| Ситуация | Код |
|---|---|
| Успех | `0` |
| Ошибка argv/валидации/хранилища до handler | `2` |
| Ошибка внутри handler | `1` |
| Числовой возврат handler | `0..255` |

`--help` и `--version` завершаются с кодом `0` и не создают хранилища.

## Проверка конфига

```bash
bun packages/core/src/validate.ts cli.json
bun packages/core/src/validate.ts --storages cli.json
bun packages/core/src/validate.ts --json cli.json
```

`--storages` проверяет существующие файлы хранилищ и ничего не создаёт.
