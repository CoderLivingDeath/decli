# Сборка (`decli build`)

`decli build` собирает конфиг и используемые обработчики в один ESM-файл, который запускается без исходного `cli.json` и без handler-файлов.

```bash
decli build --config spec/example.json
node spec/dist/example-cli.bundle.js greet World
```

## Команда

```bash
decli build --config <path> [--minify|--no-minify] [--sourcemap]
```

| Флаг | Значение |
|---|---|
| `--config` | Путь к конфигу, обязателен |
| `--minify` | Включить минификацию (по умолчанию включена) |
| `--no-minify` | Отключить минификацию |
| `--sourcemap` | Встроенный inline source map |
| `-h`, `--help` | Справка build-режима |

`decli build` — отдельный режим раннера. Пользовательская команда `build` запускается как обычно: `decli ./cli.json build`.

## Что поддерживается

- ESM.
- `platform: "node"` и `platform: "bun"`.
- `embedSpec: true` (по умолчанию).
- `output`, `minify`, `sourcemap` (`true`/`inline`), `external`, `define`.
- `bundle.include` — glob-модули, которые нужно принудительно включить.
- `bundle.assets` с loader’ами `text` и `json`.

## Что пока не поддерживается

- CJS.
- `platform: "deno"` и `"neutral"`.
- `embedSpec: false`.
- `sourcemap: "external"` и `"linked"`.
- `assets` loader `file` и `dataurl`/`base64` (в текущем Bun loader mapping).
- `legalComments`, отличные от `none`.
- Экзотические `bundle.target` (поле принимается, но target определяется платформой).

При использовании неподдерживаемой опции сборка завершается ошибкой с кодом `2`, а не игнорирует её молча.

## Поля bundle

```json
{
  "bundle": {
    "output": "./dist/example-cli.bundle.js",
    "format": "esm",
    "platform": "node",
    "minify": true,
    "sourcemap": false,
    "embedSpec": true,
    "external": ["sharp"],
    "define": {
      "process.env.NODE_ENV": "\"production\""
    },
    "include": ["./handlers/plugins/**/*.ts"],
    "assets": {
      ".txt": "text",
      ".json": "json"
    }
  }
}
```

`output` по умолчанию: `./dist/<name>.bundle.js` относительно каталога конфига.

## Как собирается

1. Конфиг загружается, `$include` раскрывается, схема валидируется.
2. Собираются ссылки из:
   - `handler`;
   - `validate` команд;
   - `args[].validate`;
   - `options[].validate`;
   - `hooks[].handler`;
   - `storages[].validate`.
3. В entry импортируются только эти модули.
4. Для JSON/TOML/YAML конфиг вшивается как объект.
5. Для TS-конфига entry импортирует сам модуль конфига, чтобы сохранить inline-функции.
6. `Bun.build` собирает один ESM-файл; `splitting` выключен.
7. Собранный entry вызывает `runEmbedded`, который не читает конфиг с диска.

## Storages

Storages **не вшиваются** в бандл. В бандл попадает только описание конфига и код. Файлы/каталоги хранилищ создаются и валидируются при запуске бандла по обычным правилам `base`, `create` и `cleanup`.

Для бандла:

- `base: "config"` и `base: "app"` указывают на каталог запускаемого файла;
- `base: "cwd"` — на текущую рабочую директорию;
- `base: "temp"` — на системный temp.

## Standalone executable

Сам `decli` тоже можно собрать как standalone-файл:

```bash
bun build apps/client/src/bin/decli.ts --compile --outfile decli.exe
```

Он запускает конфиги без Bun, но команда `decli build` внутри такого `.exe` недоступна:
для неё нужен исходный checkout `packages/core/src/index.ts`.

## Ограничения размера

В бандл попадает runtime decli. Для маленьких CLI это может быть заметнее, чем сами обработчики. Минификация включена по умолчанию; `--no-minify` полезен для отладки.

## Проверка

```bash
bun run build
make build
bun apps/client/src/bin/decli.ts build --config spec/example.json
node spec/dist/example-cli.bundle.js --help
bun test tests/build.test.ts
```
