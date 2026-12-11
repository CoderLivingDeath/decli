# Сборка (`decli build`)

`decli build` собирает конфиг и используемые обработчики в один JS-файл (ESM или CJS), который запускается без исходных handler-файлов. При `embedSpec: true` (по умолчанию) конфиг тоже вшит; при `embedSpec: false` он читается при запуске.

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
| `--sourcemap` | Встроенный inline source map (переопределяет спеку) |
| `-h`, `--help` | Справка build-режима |

`decli build` — отдельный режим раннера. Пользовательская команда `build` запускается как обычно: `decli ./cli.json build`.

## Что поддерживается

- ESM и CJS.
- `platform: "node" | "bun" | "deno" | "neutral"`.
- `embedSpec: true` (по умолчанию) и `false`.
- `output`, `minify`, `sourcemap` (`true`/`inline`/`external`), `external`, `define`.
- `bundle.include` — glob-модули, которые нужно принудительно включить.
- `bundle.assets` с loader’ами `text`, `json`, `file`, `dataurl`, `base64`.
- `legalComments`: `none`, `inline`, `eof`.

## Форматы и платформы

- `format: "esm"` требует `.js` или `.mjs`; `format: "cjs"` — `.js` или `.cjs`.
- У Bun нет target’ов `deno` и `neutral`: оба собираются как node-совместимый ESM. Этого достаточно для запуска в Deno и в любом Node-совместимом окружении; браузерный polyfill не используется.
- `bundle.target` схема принимает, но сборка его не использует: target определяется `platform`.
- Code splitting не поддерживается: код выхода — один файл.

## Ассеты и source map

- `text` вшивает содержимое как строку, `json` — как значение.
- `dataurl` вшивает data URL, `base64` — только base64-строку.
- `file` копирует файл рядом с бандлом под хэшированным именем и экспортирует относительный путь. Это единственный loader, который создаёт дополнительный файл.
- `sourcemap: "external"` создаёт `.map` рядом с бандлом и добавляет `//# sourceMappingURL`; `true`/`"inline"` оставляют карту внутри файла.

## Legal comments

- `none` (по умолчанию) удаляет комментарии вида `/*! ... */`.
- `inline` оставляет их на месте.
- `eof` переносит их в конец файла.

## embedSpec: false

Спека не вшивается: бандл читает конфиг во время запуска относительно своего каталога. Конфиг нужно распространять вместе с бандлом. Обработчики и валидаторы при этом остаются вшитыми. Для Node конфиг должен быть JSON/TOML/YAML; TypeScript-конфиг читается только под Bun.

## Что пока не поддерживается

- Экзотические `bundle.target` (поле принимается, но target определяется платформой).
- Code splitting и несколько entry-точек.
- Ассеты с loader’ами вне списка `text`, `json`, `file`, `dataurl`, `base64`.

При использовании неподдерживаемой опции или несовместимой пары формат/расширение сборка завершается ошибкой с кодом `2`, а не игнорирует её молча.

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
    "legalComments": "none",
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
6. При `embedSpec: false` entry вычисляет путь к конфигу от `process.argv[1]` и загружает его через `loadConfig` при запуске.
7. `Bun.build` собирает один ESM или CJS-файл; `splitting` выключен.
8. Собранный entry вызывает `runEmbedded`, который не читает вшитый конфиг с диска.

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
