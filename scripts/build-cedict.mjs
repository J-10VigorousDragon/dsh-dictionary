#!/usr/bin/env node
/**
 * build-cedict.mjs — 把 CC-CEDICT 原始词表打包成插件用的紧凑 JSON。
 *
 * 输入：CC-CEDICT（CC BY-SA 4.0，https://cc-cedict.org/wiki/start）
 *   行格式：`繁體 简体 [pin1 yin1] /def1/def2/.../`
 *   以 # 开头的是注释。
 *
 * 输出：data/cedict.json.gz
 *   { "v": 1, "entries": [ ["简体", "繁體", "拼音原始串", ["释义1", "释义2"]], ... ] }
 *   entries 按简体码点序排列，拼音保留数字声调。
 *
 * 用法：
 *   node scripts/build-cedict.mjs                 # 自动找 .cache/cedict/，缺失则下载
 *   node scripts/build-cedict.mjs --input <file>  # 指定本地原始文件（支持 .gz 与明文）
 *
 * 幂等：同一输入重复构建，产物字节一致。
 */
import { promises as fs } from 'node:fs'
import { createWriteStream } from 'node:fs'
import zlib from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const OUT_FILE = path.join(ROOT, 'data', 'cedict.json.gz')
const CACHE_DIR = path.join(ROOT, '.cache', 'cedict')
const CACHE_RAW = path.join(CACHE_DIR, 'cedict_ts.u8')
const CACHE_GZ = path.join(CACHE_DIR, 'cedict_ts.u8.gz')
const SOURCE_URL =
  'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz'

/** 一条词条：`繁 简 [拼音] /释义/释义/` */
const ENTRY_RE = /^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s+\/(.*)\/\s*$/

function parseArgs(argv) {
  const out = { input: '' }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input') out.input = argv[++i] || ''
  }
  return out
}

async function exists(file) {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

async function download(target) {
  console.log('下载 CC-CEDICT：' + SOURCE_URL)
  const res = await fetch(SOURCE_URL)
  if (!res.ok) throw new Error('下载失败：HTTP ' + res.status)
  const buffer = Buffer.from(await res.arrayBuffer())
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, buffer)
  console.log('已保存 ' + target + '（' + buffer.length + ' 字节）')
}

/** 找出可用的原始文件：--input > .cache 明文 > .cache gzip > 下载 */
async function resolveSource(input) {
  if (input) {
    if (!(await exists(input))) throw new Error('--input 指向的文件不存在：' + input)
    return input
  }
  if (await exists(CACHE_RAW)) return CACHE_RAW
  if (await exists(CACHE_GZ)) return CACHE_GZ
  await download(CACHE_GZ)
  return CACHE_GZ
}

async function readSource(file) {
  const buffer = await fs.readFile(file)
  // gzip 魔数 0x1f 0x8b
  if (buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    return zlib.gunzipSync(buffer).toString('utf8')
  }
  return buffer.toString('utf8')
}

/** 解析全部词条，返回 [[简, 繁, 拼音, [释义]], ...] */
export function parseCedict(text) {
  const entries = []
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.charCodeAt(0) === 35 /* # */) continue
    const m = ENTRY_RE.exec(line)
    if (!m) continue
    const trad = m[1]
    const simp = m[2]
    const pinyin = m[3].trim()
    const raw = m[4].trim()
    const definitions = raw
      .split('/')
      .map((item) => item.trim())
      .filter(Boolean)
    if (!simp || !definitions.length) continue
    entries.push([simp, trad, pinyin, definitions])
  }
  // 简体码点序；同一简体按拼音稳定排序，保证多音字顺序可预期、构建幂等
  entries.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1
    if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1
    return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0
  })
  return entries
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const source = await resolveSource(args.input)
  console.log('原始文件：' + source)
  const text = await readSource(source)
  const entries = parseCedict(text)
  if (!entries.length) throw new Error('解析结果为空，请检查输入文件格式')

  const uniqueSimp = new Set(entries.map((item) => item[0])).size
  const payload = JSON.stringify({ v: 1, entries })
  const gz = zlib.gzipSync(Buffer.from(payload, 'utf8'), { level: 9 })

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true })
  await fs.writeFile(OUT_FILE, gz)

  const sha = (await import('node:crypto')).createHash('sha256').update(gz).digest('hex')
  console.log('词条 ' + entries.length + ' 条 / 唯一简体 ' + uniqueSimp + ' 个')
  console.log('原始 JSON ' + (payload.length / 1048576).toFixed(1) + ' MB → gzip ' + (gz.length / 1048576).toFixed(2) + ' MB')
  console.log('输出 ' + OUT_FILE)
  console.log('SHA-256 ' + sha)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((error) => {
    console.error('构建失败：' + (error && error.message ? error.message : error))
    process.exit(1)
  })
}
