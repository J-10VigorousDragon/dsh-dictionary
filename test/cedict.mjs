/**
 * CC-CEDICT 汉英索引回归测试。
 *
 * 运行：node test/cedict.mjs
 * 依赖：data/cedict.json.gz（node scripts/build-cedict.mjs 生成）
 */
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)
const dataFile = path.join(root, 'data', 'cedict.json.gz')
const { loadCedict, makeCedictIndex, toneMark } = await import(
  pathToFileURL(path.join(root, 'src', 'host', 'cedict.js')).href
)

let passed = 0
let failed = 0
function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log('  [ok]   ' + name)
  } else {
    failed += 1
    console.log('  [FAIL] ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail).slice(0, 300)))
  }
}
function eq(name, actual, expected) {
  check(name + '（期望 ' + JSON.stringify(expected) + '）', actual === expected, actual)
}

console.log('='.repeat(72))
console.log('1. 数据文件')
console.log('='.repeat(72))
const stat = await fs.stat(dataFile).catch(() => null)
check('data/cedict.json.gz 存在', Boolean(stat), dataFile)
const raw = await fs.readFile(dataFile)
eq('gzip 魔数', raw[0] === 0x1f && raw[1] === 0x8b, true)
console.log('  体积 ' + (raw.length / 1048576).toFixed(2) + ' MB')

console.log('\n' + '='.repeat(72))
console.log('2. 加载与性能')
console.log('='.repeat(72))
const before = process.memoryUsage().heapUsed
const t0 = Date.now()
const idx = await loadCedict(dataFile)
const loadMs = Date.now() - t0
const heapMb = (process.memoryUsage().heapUsed - before) / 1048576
console.log('  加载 ' + loadMs + 'ms · heap 增量 ' + heapMb.toFixed(1) + 'MB · 词条 ' + idx.size)
check('加载 < 1500ms', loadMs < 1500, loadMs)
eq('size 合理（>10 万）', idx.size > 100000, true)

console.log('\n' + '='.repeat(72))
console.log('3. 已知词条')
console.log('='.repeat(72))
const pao = idx.lookup('跑')
check('跑 有两个读音', pao.length === 2, pao.map((e) => e.pinyin))
check('跑 含有 pao3 → to run', pao.some((e) => e.pinyin === 'pao3' && e.definitions.some((d) => d.includes('to run'))), pao.map((e) => e.definitions[0]))
check('跑 pao3 声调转换正确', pao.some((e) => e.pinyinTone === 'pǎo'), pao.map((e) => e.pinyinTone))

const zg = idx.lookup('中国')
eq('中国 唯一命中', zg.length, 1)
eq('中国 拼音声调', zg[0] && zg[0].pinyinTone, 'Zhōng guó')
check('中国 释义含 China', zg[0] && zg[0].definitions.includes('China'), zg[0] && zg[0].definitions)

const long = idx.lookup('训读')
check('长释义条目存在', long.length >= 1, long.length)
check('长释义未被截断（>200 字符）', long[0] && long[0].definitions.join('').length > 200, long[0] && long[0].definitions[0].length)

const da = idx.lookup('打')
check('打 多义（definitions > 1）', da.length >= 1 && da[0].definitions.length > 1, da.map((e) => e.pinyin))

const pl = idx.lookup('漂亮')
check('漂亮 释义含 pretty', pl[0] && pl[0].definitions.some((d) => d.includes('pretty')), pl[0] && pl[0].definitions)

console.log('\n' + '='.repeat(72))
console.log('4. 繁体查询')
console.log('='.repeat(72))
const long2 = idx.lookup('龍')
check('龍 能查到', long2.length >= 1, long2.length)
check('龍 返回简体 word', long2.every((e) => e.word === '龙'), long2.map((e) => e.word))
check('龍 返回繁体字段', long2.every((e) => e.trad === '龍'), long2.map((e) => e.trad))
check('has 简体/繁体都真', idx.has('中国') && idx.has('中國'), [idx.has('中国'), idx.has('中國')])

console.log('\n' + '='.repeat(72))
console.log('5. 未收录与补全')
console.log('='.repeat(72))
const miss = idx.lookup('这是不存在的词甲甲甲')
eq('未收录返回空数组', miss.length, 0)
eq('has 未收录为 false', idx.has('这是不存在的词甲甲甲'), false)
const sug = idx.suggest('中', 8)
check('suggest 中 有候选', sug.length > 0, sug)
check('suggest 全部以中开头', sug.every((w) => w.startsWith('中')), sug)
check('suggest 受 limit 约束', idx.suggest('中', 3).length <= 3, idx.suggest('中', 3))
check('suggest 去重', new Set(sug).size === sug.length, sug)

console.log('\n' + '='.repeat(72))
console.log('6. toneMark 单测')
console.log('='.repeat(72))
eq('pao3', toneMark('pao3'), 'pǎo')
eq('Zhong1 guo2', toneMark('Zhong1 guo2'), 'Zhōng guó')
eq('le5 轻声不标', toneMark('le5'), 'le')
eq('nv3 → nǚ', toneMark('nv3'), 'nǚ')
eq('lve4 → lüè', toneMark('lve4'), 'lüè')
eq('gui4 → guì', toneMark('gui4'), 'guì')
eq('liu2 → liú', toneMark('liu2'), 'liú')
eq('空串', toneMark(''), '')

console.log('\n' + '='.repeat(72))
console.log('7. 纯函数注入')
console.log('='.repeat(72))
const injected = makeCedictIndex([
  ['测试', '測試', 'ce4 shi4', ['test', 'to test']],
  ['跑', '跑', 'pao3', ['to run']],
])
eq('注入后 size', injected.size, 2)
eq('注入后 lookup 命中', injected.lookup('测试')[0].word, '测试')
eq('注入后繁体可查', injected.lookup('測試')[0].word, '测试')
eq('注入后 has', injected.has('跑'), true)
eq('注入后未收录', injected.lookup('没有').length, 0)
let threw = false
try {
  makeCedictIndex('不是数组')
} catch {
  threw = true
}
check('非法入参抛 TypeError', threw)

console.log('\n' + '='.repeat(72))
console.log('8. 加载失败路径')
console.log('='.repeat(72))
async function expectThrow(name, fn, keyword) {
  try {
    await fn()
    check(name, false, '没有抛错')
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    check(name, !keyword || message.includes(keyword), message)
  }
}
await expectThrow('缺文件抛错并带路径', () => loadCedict(path.join(root, 'data', 'no-such-file.gz')), 'no-such-file.gz')
await expectThrow('空路径抛错', () => loadCedict(''), '路径')

console.log('\n' + '='.repeat(72))
console.log('9. 汇总')
console.log('='.repeat(72))
console.log('  数据文件：data/cedict.json.gz（' + (raw.length / 1048576).toFixed(2) + 'MB）')
console.log('  词条数：' + idx.size + ' · 加载 ' + loadMs + 'ms · heap 增量 ' + heapMb.toFixed(1) + 'MB')
console.log('  断言 ' + passed + ' 项，失败 ' + failed + ' 项')
if (failed) {
  console.log('  ✗ 测试未全部通过')
  process.exit(1)
}
console.log('  ✓ 全部通过')
