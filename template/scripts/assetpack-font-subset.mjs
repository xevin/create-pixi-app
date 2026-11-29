import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { checkExt, createNewAssetAt } from "@assetpack/core"
import subsetFont from "subset-font"

const require = createRequire(import.meta.url)

const BASE_CHARSET = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~"
const EXTRA_CHARSET = "«»—–…№×÷§©®°±≈Ёё\u00a0"
const SOURCE_EXTENSIONS = /\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte|html)$/

const ALPHABETS = {
  en: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
  ru: "абвгдеёжзийклмнопрстуфхцчшщъыьэюяАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ",
}

const SORT = (a, b) => a.codePointAt(0) - b.codePointAt(0)

function walk(dir, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else if (SOURCE_EXTENSIONS.test(entry.name)) files.push(full)
  }
}

function listSources(entries) {
  const files = []
  for (const entry of entries) {
    const full = path.resolve(process.cwd(), entry)
    if (!fs.existsSync(full)) continue
    if (fs.statSync(full).isDirectory()) walk(full, files)
    else if (SOURCE_EXTENSIONS.test(full)) files.push(full)
  }
  return files
}

function collectFileChars(files) {
  let result = ""
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8")
    for (const match of text.matchAll(/'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\]*)`/g)) {
      result += match[1] ?? match[2] ?? match[3] ?? ""
    }
  }
  return result
}

export function collectFontCharset({
  locales = "auto",
  localesFile = "src/locales.js",
  sources = ["src"],
  extra = "",
} = {}) {
  if (locales !== "auto" && !Array.isArray(locales)) {
    throw new Error("[font-subset] locales ожидает 'auto' или массив языков, например ['ru', 'en']")
  }

  const file = localesFile ? path.resolve(process.cwd(), localesFile) : null
  const hasFile = Boolean(file && fs.existsSync(file))
  let languages = []
  let text = ""

  if (hasFile) {
    const dictionaries = require(file).default
    const available = [...new Set(Object.values(dictionaries).flatMap((entry) => Object.keys(entry)))]
    languages = locales === "auto" ? available : locales.filter((lang) => available.includes(lang))
    if (languages.length === 0) throw new Error(`[font-subset] в ${localesFile} нет языков: ${locales}`)
    for (const entry of Object.values(dictionaries)) {
      for (const lang of languages) text += entry[lang] ?? ""
    }
  } else if (locales !== "auto") {
    languages = [...locales]
    for (const lang of languages) {
      const alphabet = ALPHABETS[lang]
      if (!alphabet) {
        throw new Error(`[font-subset] нет встроенного алфавита для "${lang}": задай charset, extra или sources`)
      }
      text += alphabet
    }
  } else {
    const reason = file ? `${localesFile} не найден` : "localesFile отключён"
    console.warn(`[font-subset] ${reason}: символы беру из sources, языки не определены`)
  }

  if (sources?.length) text += collectFileChars(listSources(sources))
  if (!text.trim() && !extra.trim()) {
    throw new Error("[font-subset] пустой набор символов: задай locales, sources, extra или charset")
  }

  const charset = [...new Set(BASE_CHARSET + EXTRA_CHARSET + text + extra)].sort(SORT).join("")
  return { charset, languages }
}

function readCmap(buffer) {
  const codepoints = new Set()
  const numTables = buffer.readUInt16BE(4)
  let cmapOffset = null
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16
    if (buffer.toString("ascii", record, record + 4) === "cmap") {
      cmapOffset = buffer.readUInt32BE(record + 8)
      break
    }
  }
  if (cmapOffset === null) return codepoints

  const count = buffer.readUInt16BE(cmapOffset + 2)
  for (let i = 0; i < count; i++) {
    const offset = cmapOffset + buffer.readUInt32BE(cmapOffset + 4 + i * 8 + 4)
    const format = buffer.readUInt16BE(offset)
    if (format === 4) {
      const segments = buffer.readUInt16BE(offset + 6) / 2
      const ends = offset + 14
      const starts = ends + segments * 2 + 2
      for (let s = 0; s < segments; s++) {
        const end = buffer.readUInt16BE(ends + s * 2)
        const start = buffer.readUInt16BE(starts + s * 2)
        for (let c = start; c <= end && c !== 0xffff; c++) codepoints.add(c)
      }
    } else if (format === 12) {
      const groups = buffer.readUInt32BE(offset + 12)
      for (let g = 0; g < groups; g++) {
        const group = offset + 16 + g * 12
        const start = buffer.readUInt32BE(group)
        const end = buffer.readUInt32BE(group + 4)
        for (let c = start; c <= end; c++) codepoints.add(c)
      }
    }
  }
  return codepoints
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`

export function fontSubset({
  charset,
  targetFormat = "woff2",
  noHinting = false,
  quiet = false,
  locales,
  localesFile,
  sources,
  extra,
} = {}) {
  const resolvedCharset = charset || collectFontCharset({ locales, localesFile, sources, extra }).charset

  return {
    folder: false,
    name: "font-subset",
    defaultOptions: { charset: resolvedCharset, targetFormat, noHinting },
    test(asset) {
      return !asset.isFolder && checkExt(asset.path, ".ttf", ".otf")
    },
    async transform(asset, options) {
      const source = asset.buffer
      const output = await subsetFont(source, options.charset, {
        targetFormat: options.targetFormat,
        noHinting: options.noHinting,
      })

      const newFileName = asset.filename.replace(/\.(ttf|otf)$/i, `.${options.targetFormat}`)
      const newAsset = createNewAssetAt(asset, newFileName)
      newAsset.buffer = output

      if (!quiet) {
        const available = readCmap(source)
        const requested = [...options.charset]
        const missing = requested.filter((char) => char.trim() !== "" && !available.has(char.codePointAt(0)))
        console.log(
          `[font-subset] ${asset.filename}: ${kb(source.length)} → ${kb(output.length)} ${options.targetFormat}, ` +
            `${requested.length} символов` +
            (missing.length ? `, в шрифте нет: ${missing.join(" ")}` : ", все символы на месте"),
        )
      }

      return [newAsset]
    },
  }
}
