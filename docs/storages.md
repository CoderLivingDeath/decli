# Хранилища

Хранилища — именованные файлы и каталоги, которые decli создаёт, проверяет, отдаёт обработчику и при необходимости удаляет.

```json
{
  "storages": {
    "projects": {
      "type": "config",
      "format": "json",
      "base": "config",
      "path": "storages/projects.json",
      "create": "onLoad",
      "cleanup": "never"
    }
  }
}
```

В обработчике:

```ts
const projects = await ctx.storages.projects.read();
await ctx.storages.projects.write([...projects, newProject]);
```

## Общие поля

| Поле | Тип | По умолчанию | Описание |
|---|---|---|---|
| `type` | `config \| env \| log \| temp \| custom` | — | Тип хранилища |
| `base` | `app \| cwd \| config \| temp` | `cwd`, для `temp` — `temp` | База пути |
| `path` | string | — | Относительный путь внутри базы |
| `create` | `never \| onLoad \| onRun \| onAccess` | `never`, для `log` — `onLoad`, для `temp` — `onRun` | Когда создавать |
| `cleanup` | `never \| always \| onSuccess \| onError` | `never`, для `temp` — `always` | Когда удалять |
| `required` | boolean | `false` | Проверять наличие/содержимое до handler |
| `validate` | string \| function | нет | Валидатор значения |
| `$comment` | string | нет | Заметка автора |

Имена хранилищ — `camelCase` и доступны как `ctx.storages.<name>`.

## Базы путей

| `base` | Каталог |
|---|---|
| `app` | `RunOptions.appDir`; если не задан — каталог корневого конфига |
| `cwd` | `RunOptions.cwd` или `process.cwd()` |
| `config` | Каталог корневого конфига |
| `temp` | `RunOptions.tempDir` или `os.tmpdir()/decli` |

Пути только относительные. Выход за пределы базы через `..` и абсолютные пути отклоняются. Два хранилища не могут указывать на один и тот же путь.

Для `temp` без `path` имя генерируется как `<prefix><uuid>`; `prefix` по умолчанию `decli-`.

## Типы

### `config`

Структурированный JSON/TOML/YAML-файл.

```json
{
  "type": "config",
  "format": "yaml",
  "base": "app",
  "path": "config/app.yaml",
  "required": true,
  "create": "never",
  "cleanup": "never",
  "initial": {},
  "validate": "./handlers/config.ts#validate"
}
```

- `format`: `json`, `toml`, `yaml`; если не указан — по расширению.
- `read()` возвращает распарсенное значение.
- `write(value)` сериализует и атомарно записывает.
- При создании без `initial` пишется `{}`.

### `env`

Простой `.env`-файл.

```json
{
  "type": "env",
  "base": "cwd",
  "path": ".env.local",
  "requiredKeys": ["API_URL", "TOKEN"],
  "create": "never",
  "cleanup": "never",
  "initial": { "TOKEN": "from-init" }
}
```

- Поддержка `KEY=value`, `export KEY=value`, комментариев и кавычек.
- Интерполяции переменных нет.
- `read()`, `write(values)`, `get(key)`, `requireKeys(keys?)`.
- Не изменяет `process.env` автоматически.
- `requiredKeys` проверяются при валидации.

### `log`

Append-only лог.

```json
{
  "type": "log",
  "base": "config",
  "path": "storages/logs/app.jsonl",
  "format": "jsonl",
  "level": "info",
  "sink": true,
  "create": "onLoad",
  "cleanup": "never"
}
```

- `format`: `text` или `jsonl`.
- `level`: `debug`, `info`, `warn`, `error`.
- `sink: true` дублирует `ctx.log(...)` в файл.
- `write(level, message, meta?)` — синхронная запись.
- `append(text)` — добавить произвольную строку.
- Файл не перезаписывается: старые записи сохраняются между запусками.
- Ротации логов пока нет.

### `temp`

Временный файл или каталог.

```json
{
  "type": "temp",
  "base": "temp",
  "kind": "dir",
  "prefix": "tasks-",
  "create": "onAccess",
  "cleanup": "always"
}
```

- `kind`: `file` или `dir`.
- `path` можно не указывать при `base: "temp"`.
- `initial` допустим только для файла.
- `ctx.storages.<name>.path` доступен после `ensure()`.
- Удаляется только то, что создал runner.

### `custom`

Произвольный файл или каталог.

```json
{
  "type": "custom",
  "base": "cwd",
  "path": "state.json",
  "kind": "file",
  "format": "json",
  "create": "onAccess",
  "cleanup": "never"
}
```

- `kind: "file"` + `format` — чтение/запись через парсер.
- `kind: "file"` без `format` — строковое чтение/запись.
- `kind: "dir"` — `path`, `exists()`, `ensure()`, `remove()`, без `read()`/`write()`.

## Жизненный цикл

| `create` | Когда |
|---|---|
| `never` | Не создавать; отсутствие — ошибка при обращении |
| `onLoad` | После загрузки/валидации конфига; `--help`/`--version` не создают |
| `onRun` | После argv/валидаторов, перед `beforeRun` |
| `onAccess` | Лениво при первом обращении |

| `cleanup` | Когда |
|---|---|
| `never` | Не удалять |
| `always` | После запуска, при успехе и ошибке |
| `onSuccess` | Только при коде `0` |
| `onError` | Только при ненулевом коде |

Очистка выполняется после `onError`-хука. Ошибка очистки пишет warning в stderr и не меняет код выхода. Удаляются только ресурсы, созданные текущим запуском.

## Валидация

Три уровня:

1. **Схема конфига** — типы, обязательные поля, конфликтующие комбинации.
2. **Preflight** — пути, границы базы, тип файла/каталога, `required` и содержимое существующих `required`-хранилищ.
3. **Содержимое** — парсинг `config`/`custom`, `requiredKeys` у `env`, опциональный `validate`.

Валидатор значения:

```ts
import type { Context, JsonValue } from "decli";

export function validate(
  value: JsonValue,
  ctx: Context,
): string | undefined {
  return value === null ? "value must not be null" : undefined;
}
```

Можно вернуть строку или массив `{ path, message }`.

Ошибки до handler — код `2`. Ошибка чтения/записи внутри handler — код `1`.

## API

```ts
interface StorageHandle {
  readonly name: string;
  readonly type: StorageType;
  readonly kind: "file" | "dir";
  readonly path: string;
  readonly createdByRunner: boolean;
  exists(): Promise<boolean>;
  preflight(): Promise<StorageValidationResult>;
  ensure(context?: Context): Promise<void>;
  validate(context?: Context): Promise<StorageValidationResult>;
  remove(): Promise<void>;
}
```

Дополнительно:

- `ConfigStorageHandle`: `read()`, `write(value)`.
- `EnvStorageHandle`: `read()`, `write(values)`, `get(key)`, `requireKeys(keys?)`.
- `LogStorageHandle`: `write(level, message, meta?)`, `append(text)`.
- `CustomStorageHandle`: `read()`, `write(value)`.

## Проверка без запуска

```bash
bun packages/core/src/validate.ts --storages cli.json
bun packages/core/src/validate.ts --storages --json cli.json
```

Проверяются существующие ресурсы. Отсутствующие хранилища с `create != never` пропускаются, потому что будут созданы при запуске.

## Примеры

- [`examples/tasks`](../examples/tasks) — `config`, `log`, `temp`, `custom`.
- [`examples/project-management`](../examples/project-management) — `config`, `log`.

Данные примеров лежат в `examples/*/storages/` благодаря `base: "config"` и не зависят от текущей рабочей директории.
