/**
 * cedict.js — 汉英词典索引（CC-CEDICT 离线查表）
 *
 * 数据源：CC-CEDICT（https://cc-cedict.org/wiki/start），CC BY-SA 4.0
 * 构建产物：data/cedict.json.gz（由 scripts/build-cedict.mjs 生成）
 *   结构：{ "v": 1, "entries": [ ["简体", "繁體", "pin1 yin1", ["释义", ...]], ... ] }
 *
 * 查询策略：
 *   - 同时按简体和繁体建索引，任一命中都返回（返回的 word 统一是简体）
 *   - 同一简体可能有多条（多音字，如「跑」pao2/pao3），全部返回、按拼音排序
 *
 * 模块顶层不做 IO。
 */
import fsp from 'node:fs/promises'
import zlib from 'node:zlib'

const GZIP_MAGIC_0 = 0x1f
const GZIP_MAGIC_1 = 0x8b

/** 有 a/e/o 时优先标调的元音；其余情况标在最后一个元音上。 */
function pickToneIndex(body) {
  for (let i = 0; i < body.length; i++) {
    if (body[i] === 'a') return i
  }
  for (let i = 0; i < body.length; i++) {
    if (body[i] === 'e') return i
  }
  const ou = body.indexOf('ou')
  if (ou >= 0) return ou
  for (let i = body.length - 1; i >= 0; i--) {
    if ('aeiouüv'.includes(body[i])) return i
  }
  return -1
}

const VOWEL_TONES = {
  a: ['a', 'ā', 'á', 'ǎ', 'à'],
  e: ['e', 'ē', 'é', 'ě', 'è'],
  i: ['i', 'ī', 'í', 'ǐ', 'ì'],
  o: ['o', 'ō', 'ó', 'ǒ', 'ò'],
  u: ['u', 'ū', 'ú', 'ǔ', 'ù'],
  ü: ['ü', 'ǖ', 'ǘ', 'ǚ', 'ǜ'],
}

/**
 * 把带数字声调的拼音转成带声调符号的形式。
 *   toneMark('pao3')        -> 'pǎo'
 *   toneMark('Zhong1 guo2') -> 'Zhōng guó'
 *   toneMark('le5')         -> 'le'        （轻声不标）
 *   toneMark('nv3')         -> 'nǚ'
 *   toneMark('lve4')        -> 'lüè'
 * @param {string} pinyin
 * @returns {string}
 */
export function toneMark(pinyin) {
  const text = String(pinyin == null ? '' : pinyin).trim()
  if (!text) return ''
  return text
    .split(/\s+/)
    .map((syllable) => {
      const m = /^([A-Za-z:]+)([1-5])?$/.exec(syllable)
      if (!m) return syllable
      const tone = m[2] ? Number(m[2]) : 0
      let body = m[1].toLowerCase().replace(/u:|v/g, 'ü')
      if (tone >= 1 && tone <= 4) {
        const index = pickToneIndex(body)
        if (index >= 0) {
          const vowel = body[index]
          const variants = VOWEL_TONES[vowel]
          if (variants) body = body.slice(0, index) + variants[tone] + body.slice(index + 1)
        }
      }
      // 保留原始首字母大写（专名如 Zhong1 guo2）
      const original = m[1]
      if (original && original[0] === original[0].toUpperCase() && body) {
        body = body[0].toUpperCase() + body.slice(1)
      }
      return body
    })
    .join(' ')
}

/** 归一化查询词：去首尾空白、全角空格，大小写不敏感对拼音无意义但中文也不受影响。 */
function keyOf(value) {
  return String(value == null ? '' : value).replace(/[\s\u3000]+/g, '').trim()
}

export class CedictIndex {
  #simplish = new Map()
  #tradish = new Map()

  constructor(records) {
    if (!Array.isArray(records)) throw new TypeError('CedictIndex: records 必须是数组')
    // 只建索引，不预展开对象：12.5 万条全量构造会让 heap 翻倍、冷启变慢
    for (const record of records) {
      if (!Array.isArray(record) || record.length < 4) continue
      const simp = String(record[0] || '').trim()
      const trad = String(record[1] || '').trim()
      const defs = record[3]
      if (!simp || !Array.isArray(defs) || !defs.length) continue
      this.#push(this.#simplish, simp, record)
      if (trad && trad !== simp) this.#push(this.#tradish, trad, record)
    }
  }

  /** 把原始数组转成对外条目（lookup 时按需构造）。 */
  #toEntry(record) {
    const simp = String(record[0] || '').trim()
    const trad = String(record[1] || '').trim()
    const pinyin = String(record[2] || '').trim()
    const definitions = record[3].map((item) => String(item))
    return { word: simp, trad: trad || simp, pinyin, definitions, pinyinTone: toneMark(pinyin) }
  }

  #push(map, key, entry) {
    const list = map.get(key)
    if (list) {
      list.push(entry)
    } else {
      map.set(key, [entry])
    }
  }

  /** 唯一简体词条数。 */
  get size() {
    return this.#simplish.size
  }

  /** 是否收录该词（简体或繁体）。 */
  has(query) {
    const key = keyOf(query)
    if (!key) return false
    return this.#simplish.has(key) || this.#tradish.has(key)
  }

  /**
   * 查词。
   * @param {string} query 中文词（简体或繁体）
   * @returns {Array<{word: string, trad: string, pinyin: string, definitions: string[], pinyinTone: string}>}
   */
  lookup(query) {
    const key = keyOf(query)
    if (!key) return []
    const simp = this.#simplish.get(key)
    const trad = this.#tradish.get(key)
    if (!simp && !trad) return []
    const seen = new Set()
    const out = []
    for (const record of [...(simp || []), ...(trad || [])]) {
      const id = String(record[0]) + '\u0000' + String(record[2])
      if (seen.has(id)) continue
      seen.add(id)
      out.push(this.#toEntry(record))
    }
    out.sort((a, b) => (a.pinyin < b.pinyin ? -1 : a.pinyin > b.pinyin ? 1 : 0))
    return out
  }

  /**
   * 中文前缀补全（按简体码点序，最多 20 个字符长度差异）。
   * @param {string} prefix
   * @param {number} [limit]
   * @returns {string[]}
   */
  suggest(prefix, limit = 20) {
    const key = keyOf(prefix)
    const max = Math.max(1, Math.min(200, Number(limit) || 20))
    if (!key) return []
    const out = []
    const push = (value) => {
      if (out.length >= max) return
      if (out.includes(value)) return
      out.push(value)
    }
    for (const [word] of this.#simplish) {
      if (word.length > key.length && word.startsWith(key)) push(word)
      if (out.length >= max) break
    }
    if (out.length < max) {
      for (const [word] of this.#tradish) {
        if (word.length > key.length && word.startsWith(key)) push(word)
        if (out.length >= max) break
      }
    }
    return out.sort()
  }
}

/** 纯函数注入接口（测试/未来格式使用）。 */
export function makeCedictIndex(records) {
  return new CedictIndex(records)
}

/**
 * 从 gzip JSON 加载汉英索引。
 * @param {string} filePath
 * @returns {Promise<CedictIndex>}
 */
export async function loadCedict(filePath) {
  const target = String(filePath || '')
  if (!target) throw new Error('loadCedict: 需要数据文件路径')
  let buffer
  try {
    buffer = await fsp.readFile(target)
  } catch (error) {
    throw new Error('loadCedict: 读取失败 ' + target + ' —— ' + (error && error.message ? error.message : error))
  }
  if (buffer.length < 2 || buffer[0] !== GZIP_MAGIC_0 || buffer[1] !== GZIP_MAGIC_1) {
    throw new Error('loadCedict: ' + target + ' 不是 gzip 文件，请运行 node scripts/build-cedict.mjs 重新生成')
  }
  let parsed
  try {
    parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'))
  } catch (error) {
    throw new Error('loadCedict: ' + target + ' 解压或解析失败 —— ' + (error && error.message ? error.message : error))
  }
  const records = parsed && Array.isArray(parsed.entries) ? parsed.entries : Array.isArray(parsed) ? parsed : null
  if (!records || !records.length) {
    throw new Error('loadCedict: ' + target + ' 条目为空，请运行 node scripts/build-cedict.mjs 重新生成')
  }
  return new CedictIndex(records)
}
