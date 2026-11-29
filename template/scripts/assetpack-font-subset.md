# Сабсет шрифтов для assetpack

Пайп для `@assetpack/core`: режет `.ttf`/`.otf` до символов, которые реально есть в проекте,
и отдаёт `.woff2`. Полный вариативный Roboto 468 КБ превращается в ~78 КБ (150 символов, ru+en).

## Зависимости

- Node.js 20.19+ / 22.12+ — нужен `require()` для ESM-файла локалей.
- `@assetpack/core` — уже есть в любом проекте на assetpack.
- `subset-font` (devDependency) — harfbuzz (hb-subset) в wasm, ставится обычным npm, Python не нужен.

```bash
npm i -D subset-font
```

Больше ничего: woff2 пишет сам `subset-font`, `@napi-rs/woff-build` не требуется.

## Установка в другой проект

1. Скопируй `scripts/assetpack-font-subset.mjs` в `<project>/scripts/`.
   Шрифты должны лежать в папке `entry` assetpack (например `_raw_assets/fonts/`).

2. `.assetpack.js` — пайп идёт **первым**, до `pixiPipes()`:

```js
import { pixiPipes } from "@assetpack/core/pixi"
import { fontSubset } from "./scripts/assetpack-font-subset.mjs"

export default {
  entry: "./_raw_assets",
  output: "./assets",
  pipes: [
    fontSubset({ locales: ["ru", "en"] }),
    ...pixiPipes({}),
  ],
}
```

3. Импорт в коде — на выходе будет `assets/fonts/<имя>.woff2`:

```js
import roboto from "../assets/fonts/Roboto-VariableFont.woff2"

await Assets.load({ src: roboto, data: { family: "Roboto" } })
```

pixi.js понимает `woff2` (`font/woff2` и расширение есть в `loadWebFont`), Vite с большим
`assetsInlineLimit` заинлайнит его в base64.

## Параметры `fontSubset(options)`

| Параметр | Тип | По умолчанию | Что делает |
|---|---|---|---|
| `charset` | `string` | — | готовый набор символов; отключает авто-сбор |
| `locales` | `'auto'` \| `string[]` | `'auto'` | языки. `'auto'` — все из файла локалей. Массив — только они; если файла нет, берутся встроенные алфавиты (`ru`, `en`) |
| `localesFile` | `string` \| `false` | `'src/locales.js'` | словарь вида `{ KEY: { ru: "...", en: "..." } }`; `false` — не читать |
| `sources` | `string[]` \| `false` | `['src']` | папки/файлы, откуда берутся строковые литералы (`js/mjs/cjs/ts/tsx/jsx/vue/svelte/html`) |
| `extra` | `string` | `''` | символы, которых нет в строках: валюты, иконки и т.п. |
| `targetFormat` | `'woff2'` \| `'woff'` \| `'sfnt'` | `'woff2'` | формат результата |
| `noHinting` | `boolean` | `false` | выкинуть hinting (−5–6 КБ, мелкий текст чуть хуже) |
| `quiet` | `boolean` | `false` | не писать лог |

Пути считаются от текущей рабочей папки (там, где запускается `assetpack`).

### Проект без `locales.js`

```js
fontSubset({ locales: ["ru", "en"], localesFile: false })
```

или совсем вручную:

```js
fontSubset({ charset: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:!?-—«»" })
```

`collectFontCharset({ ... })` экспортируется отдельно и возвращает `{ charset, languages }` —
удобно, если набор символов нужен ещё где-то в сборке.

## Как собирается набор символов

1. базовый ASCII (`0x20–0x7E`) и типографика: `«»—–…№×÷§©®°±≈Ёё` и неразрывный пробел;
2. строки выбранных языков из `localesFile`;
3. строковые литералы из `sources` (`'...'`, `"..."`, `` `...` ``);
4. `extra`.

Дальше `subset-font` оставляет только эти глифы. Кэш assetpack хэширует `defaultOptions`
вместе с `charset`, поэтому после правки текстов шрифт пересоберётся сам — чистить
`.assetpack/` не нужно.

## Лог

```
[font-subset] Roboto-VariableFont.ttf: 457.3 KB → 77.8 KB woff2, 150 символов, все символы на месте
```

Если какого-то символа нет в исходном шрифте, он перечисляется в конце строки: глиф не появится,
браузер подставит fallback. Это предупреждение, а не ошибка сборки.

## Ограничения

- Сабсет статический: добавил новую строку — пересобери ассеты (`npm run assets:build`).
- Вариативные оси (`fvar`, `gvar`, `HVAR`) сохраняются, начертания 100–900 работают.
- `name`-таблицу hb-subset урезает — семейство задавай явно через `data.family`.
- `localesFile` должен быть ESM-модулем с `export default` (TypeScript/JSON не читаются).
- Исходный `.ttf` остаётся в `output` рядом с `.woff2`; в бандл он не попадёт, если импортируется
  только woff2.
- Пайп трогает все `.ttf`/`.otf` в `entry`; если нужен только один шрифт — добавь проверку по
  имени в `test()` или положи остальные в папку с тегом `{ignore}`.
