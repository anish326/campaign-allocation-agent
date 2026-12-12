const fs = require('node:fs'),
  { requests } = require('./data'),
  { plan } = require('./agent')
const header = fs.readFileSync('dataset/output.csv', 'utf8').trim()
const fields = header.split(',')
function cell(value) {
  const s = typeof value === 'object' ? JSON.stringify(value) : String(value)
  if (/[\r\n]/.test(s)) throw Error('Multiline field')
  return /[",]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s
}
const runs = requests.map(plan)
fs.mkdirSync('code/evaluation', { recursive: true })
fs.writeFileSync(
  'code/evaluation/traces.jsonl',
  runs.map((r) => JSON.stringify(r.trace)).join('\n') + '\n',
)
fs.writeFileSync(
  'output.csv',
  [
    header,
    ...runs.map(({ output }) => fields.map((k) => cell(output[k])).join(',')),
  ].join('\n') + '\n',
)
require('./evaluate').evaluate()
