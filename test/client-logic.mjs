/**
 * Client 侧纯逻辑回归：划词正则、方向判断、拼音/音标展示分支。
 *
 * 这些函数原样搬自 src/client/index.js（浏览器模块，无法在 node 直接 import），
 * 改动客户端逻辑时同步更新这里，能挡住「中文划词不触发」「拼音被套上 IPA 斜杠」这类回归。
 *
 * 运行：node test/client-logic.mjs
 */
let passed = 0
let failed = 0
function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log('  [ok]   ' + name)
  } else {
    failed += 1
    console.log('  [FAIL] ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail).slice(0, 200)))
  }
}
function eq(name, actual, expected) {
  check(name + '（期望 ' + JSON.stringify(expected) + '）', actual === expected, actual)
}

/* ---------------- 与 client 同源的片段 ---------------- */
const ZH_DICT_NAME = 'CC-CEDICT 汉英'
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const SELECTION_PATTERN = /^[A-Za-z\u4e00-\u9fff][A-Za-z\u4e00-\u9fff'’\- ]{0,39}$/

function formatPhonetic(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  if (text.startsWith('/') || text.startsWith('[')) return text
  return '/' + text + '/'
}
function usPhonetic(entry) {
  return formatPhonetic(entry && entry.phoneticUs)
}
function gbPhonetic(entry) {
  return formatPhonetic(entry && entry.phoneticGb)
}
function anyPhonetic(entry) {
  if (entry && (entry.lang === 'zh' || entry.dict === ZH_DICT_NAME)) {
    return String(entry.phonetic || '')
  }
  return usPhonetic(entry) || gbPhonetic(entry) || formatPhonetic(entry && entry.phonetic)
}
function firstReading(value) {
  const text = String(value || '')
  const index = text.indexOf(', ')
  return index >= 0 ? text.slice(0, index) : text
}

/* ---------------- 划词匹配 ---------------- */
console.log('='.repeat(72))
console.log('1. 划词选择模式（SELECTION_PATTERN）')
console.log('='.repeat(72))
const accept = ['apple', 'Apple', 'glasses', 'apple pie', "don't", 'well-known', '中国', '漂亮', '中华人民共和国', '中文 English']
const reject = ['', '   ', '中文，标点', '123', '!!!', 'a'.repeat(41), '中文123']
for (const word of accept) {
  check('应接受 ' + JSON.stringify(word), SELECTION_PATTERN.test(word), word)
}
for (const word of reject) {
  check('应拒绝 ' + JSON.stringify(word.slice(0, 20)), !SELECTION_PATTERN.test(word), word)
}

/* ---------------- 方向判断 ---------------- */
console.log('\n' + '='.repeat(72))
console.log('2. 方向判断（CJK_RE）')
console.log('='.repeat(72))
const zhQueries = ['中国', '跑', '龍', '漂亮', '打']
const enQueries = ['apple', 'apple pie', "don't", 'well-known']
check('中文查询都判定为 zh', zhQueries.every((q) => CJK_RE.test(q)), zhQueries.filter((q) => !CJK_RE.test(q)))
check('英文查询都判定为 en', enQueries.every((q) => !CJK_RE.test(q)), enQueries.filter((q) => CJK_RE.test(q)))
check('中英混合按 zh 处理', CJK_RE.test('iPhone手机'), true)

/* ---------------- 音标/拼音展示 ---------------- */
console.log('\n' + '='.repeat(72))
console.log('3. 音标与拼音展示')
console.log('='.repeat(72))
const zhEntry = { word: '中国', trad: '中國', phonetic: 'Zhōng guó', phoneticUs: '', phoneticGb: '', lang: 'zh', dict: ZH_DICT_NAME }
const enEntry = { word: 'apple', phonetic: "'æpl", phoneticUs: 'ˈæpəɫ', phoneticGb: 'ˈæpəl', lang: 'en', dict: 'ECDICT' }
const plainEntry = { word: 'obscure', phonetic: "'ɒbskjʊə", phoneticUs: '', phoneticGb: '', dict: 'ECDICT' }

eq('中文词收藏时保留拼音原样', anyPhonetic(zhEntry), 'Zhōng guó')
eq('中文词拼音不带 IPA 斜杠', anyPhonetic(zhEntry).startsWith('/'), false)
eq('英文词优先美音并套斜杠', anyPhonetic(enEntry), '/ˈæpəɫ/')
eq('英文词无美英音时回退词典音标', anyPhonetic(plainEntry), "/'ɒbskjʊə/")

console.log('\n' + '='.repeat(72))
console.log('4. 单词本音标列取首个读音')
console.log('='.repeat(72))
eq('多读音取第一段', firstReading('ˈskɛdʒuɫ, ˈskɛdʒʊɫ'), 'ˈskɛdʒuɫ')
eq('单读音原样', firstReading('ˈæpəl'), 'ˈæpəl')
eq('空值', firstReading(''), '')
eq('中文拼音不受影响（无逗号）', firstReading('Zhōng guó'), 'Zhōng guó')

console.log('\n' + '='.repeat(72))
console.log('汇总')
console.log('='.repeat(72))
console.log('  断言 ' + passed + ' 项，失败 ' + failed + ' 项')
process.exit(failed ? 1 : 0)
