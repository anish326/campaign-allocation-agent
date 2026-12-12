// Compare independent placements against portfolio search on the same signed quotes.
const fs = require('fs')
const assert = require('node:assert/strict')
const read = (file) =>
  fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map(JSON.parse)
const runs = read('code/evaluation/traces.jsonl')
const previous = process.argv[2]
  ? new Map(read(process.argv[2]).map((t) => [t.request.case_id, t]))
  : null
const canon = (t) =>
  JSON.stringify(
    t.output.allocations_json
      .map((a) => [a.scope.scope_id, a.ad_variant_id, a.allocation_usd])
      .sort(),
  )
assert.equal(new Set(runs.map((t) => t.request.case_id)).size, 500)
let changed = 0,
  picks = 0,
  sensitive = 0,
  unknown = 0,
  retries = 0,
  checks = 0
const rows = []
for (const t of runs) {
  if (previous && canon(t) !== canon(previous.get(t.request.case_id))) changed++
  retries += Number(t.actions.some((a) => a.action === 'recheck'))
  unknown += t.rows.filter((x) => x.art.status === 'unknown').length
  for (const a of t.output.allocations_json) {
    const match = t.rows.filter(
      (x) => x.s.scope_id === a.scope.scope_id && x.a.ad_id === a.ad_variant_id,
    )
    assert(
      match.length &&
        match.every((x) => x.art.status === 'verified' && !x.issues.length),
    )
    picks++
    const risk = t.uncertainty.find(
      (x) => x.scope === a.scope.scope_id && x.ad === a.ad_variant_id,
    )
    if (risk.sensitivity.status === 'sensitive') sensitive++
  }
  if (!t.rules.options) continue
  const total = (ls, k) => ls.reduce((s, l) => s + l[k], 0)
  const candidates = t.rules.options.filter(
    (ls) =>
      total(ls, 'price') <= t.rules.ceiling &&
      ls.every(
        (l) => !t.rules.local || l.bad * 100 <= l.base * t.rules.local,
      ) &&
      total(ls, 'bad') * 100 <= total(ls, 'base') * t.rules.guard.threshold,
  )
  candidates.sort((a, b) => total(b, 'count') - total(a, 'count'))
  const used = new Set()
  let count = 0,
    spent = 0
  for (const ls of candidates) {
    if (
      ls.some((l) => used.has(l.market)) ||
      spent + total(ls, 'price') > t.rules.ceiling
    )
      continue
    ls.forEach((l) => used.add(l.market))
    spent += total(ls, 'price')
    count += total(ls, 'count')
  }
  const best = t.optimization.alternatives.find(
    (a) => a.mask === t.optimization.selected,
  )
  assert(!best.reason)
  rows.push(
    [
      t.request.case_id,
      count,
      best.count,
      best.price,
      best.bad + '/' + best.base,
    ].join(' | '),
  )
}
const report = [
  '# V4 decision review',
  '',
  runs.length +
    ' requests and ' +
    picks +
    ' funded placements. Each funded row had a verified planner decision and no unresolved snapshot conflict.',
  previous
    ? changed + ' requests changed funding relative to the supplied V3 traces.'
    : 'No V3 file supplied for comparison.',
  retries +
    ' requests triggered targeted retrieval. ' +
    unknown +
    ' delivery rows ended with unknown creative eligibility.',
  sensitive +
    ' funded placements have a 95% Wilson interval extending beyond the individual secondary threshold. This is an advisory sensitivity check on historical rates, not a forecast or a contract violation.',
  '',
  '## Fixed booking comparison',
  '',
  'The baseline applies the account threshold separately to each purchasable option and greedily takes the most orders first, respecting market overlap, local limits and budget. This comparison covers only the supplied overlapping quotes. Values are projections.',
  '',
  'Request | Greedy orders | Portfolio orders | Portfolio spend (USD) | Projected uninstalls / installs',
  '---|---:|---:|---:|---:',
  ...rows,
  '',
  'The V3 optimizer already supported portfolio selection. These examples test the algorithm against a simpler policy and do not measure an improvement over V3. No live-model benchmark or private score is available.',
  '',
].join('\n')
console.log(report)
fs.writeFileSync('code/evaluation/benchmark.md', report)
