const assert = require('node:assert/strict')
const { requests } = require('./data'),
  { plan } = require('./agent'),
  { check } = require('./evaluate')
const runs = requests.map((q) => plan(q).trace)
function reject(label, condition, mutate) {
  const t = structuredClone(runs.find(condition))
  assert(t, label)
  check(t.request, t, t.output)
  mutate(t, t.output)
  assert.throws(
    () => check(t.request, t, t.output),
    assert.AssertionError,
    label,
  )
  console.log('Rejected', label)
}
reject(
  'overspend',
  (t) => t.output.allocations_json.length,
  (t, o) => o.allocations_json[0].allocation_usd++,
)
reject(
  'future report',
  (t) => t.rows[0].o.length,
  (t) => (t.rows[0].o[0].reported_on = '2099-01-01'),
)
reject(
  'invented citation',
  () => true,
  (t, o) => o.evidence_refs_json.push({ source_id: 'not-in-archive' }),
)
reject(
  'false secondary decision',
  () => true,
  (t, o) =>
    (o.decision_metrics_json[0].secondary.meets_limit =
      !o.decision_metrics_json[0].secondary.meets_limit),
)
reject(
  'inflated outcome count',
  () => true,
  (t, o) => o.decision_metrics_json[0].qualifying_outcomes++,
)
reject(
  'missing arm',
  (t) => t.output.comparisons_json[0]?.status === 'analyzed',
  (t, o) => o.comparisons_json[0].arms.pop(),
)
reject(
  'incorrect test price',
  (t) => t.output.comparisons_json[0]?.estimated_cost_usd,
  (t, o) => o.comparisons_json[0].estimated_cost_usd++,
)
reject(
  'incorrect test timing',
  (t) => t.output.comparisons_json[0]?.result_date,
  (t, o) =>
    (o.comparisons_json[0].fits_deadline =
      !o.comparisons_json[0].fits_deadline),
)
reject(
  'extra assignment',
  (t) => t.output.allocations_json.length,
  (t, o) => {
    o.allocations_json.push({
      ...o.allocations_json[0],
      ad_variant_id: 'no-ad',
      allocation_usd: 1,
    })
    o.unallocated_budget_usd--
  },
)
reject(
  'incorrect fixed forecast',
  (t) => t.output.decision_metrics_json[0].booking_usd,
  (t, o) => o.decision_metrics_json[0].projected_outcomes++,
)

reject(
  'altered qualifying citation',
  (t) => t.rows[0].s.eligible,
  (t, o) =>
    (o.evidence_refs_json.find(
      (e) => e.source_id === t.rows[0].outcome.report_id,
    ).detail = 'unsupported'),
)
reject(
  'incorrect arm spend',
  (t) => t.output.comparisons_json[0]?.status === 'analyzed',
  (t, o) =>
    (o.comparisons_json[0].finding = o.comparisons_json[0].finding.replace(
      /\$\d+/,
      'zero',
    )),
)
reject(
  'stale limit citation',
  (t) => t.rows.some((x) => x.s.eligible && x.limit),
  (t, o) =>
    (o.evidence_refs_json.find(
      (e) =>
        e.source_id ===
        t.rows.find((x) => x.s.eligible && x.limit).limit.limit_id,
    ).detail = 'stale'),
)
reject(
  'fabricated bundle line',
  (t) => t.request.question.includes('bundle overlaps'),
  (t, o) =>
    o.decision_metrics_json.find((m) => m.projected_installs)
      .projected_outcomes++,
)

reject(
  'wrong test quote despite internally balanced price',
  (t) => t.request.question.includes('media per arm'),
  (t, o) =>
    Object.assign(o.comparisons_json.at(-1), {
      estimated_cost_usd: 2,
      setup_fee_usd: 0,
      media_per_arm_usd: 1,
      fits_budget: true,
    }),
)
reject(
  'unrelated rationale',
  () => true,
  (t, o) => (o.rationale = 'Fund every placement.'),
)
reject(
  'invented creative timestamp',
  (t) => t.rows.some((x) => x.v.length),
  (t, o) =>
    (o.creative_recommendations_json.at(-1).reference = '99:59 red car'),
)
reject(
  'missing CTA change',
  (t) =>
    t.output.comparisons_json.some((c) =>
      c.varied.some((v) => v.startsWith('CTA ')),
    ),
  (t, o) => (o.comparisons_json[0].varied = ['copy only']),
)
reject(
  'invented benchmark',
  (t) => t.benchmark,
  (t, o) =>
    (o.evidence_refs_json.find(
      (e) => e.source_id === t.benchmark.d.delivery_id,
    ).detail = 'Unverified purchases'),
)
reject(
  'omitted required proposal',
  (t) => t.request.question.includes('awaiting approval'),
  (t, o) => (o.comparisons_json = []),
)
reject(
  'missing audit denominator',
  () => true,
  (t, o) => (o.decision_metrics_json[0].secondary.denominator = 0),
)
reject(
  'wrong incentive',
  (t) => t.request.objective === 'net_value',
  (t, o) => (o.decision_metrics_json[0].incentive_cost_usd = 500),
)
reject(
  'fabricated balance',
  () => true,
  (t, o) => (o.unallocated_budget_usd = 900),
)

const substitutions = [
  ['Decide what can go live today', 'State which version is ready today'],
  ['A useful comparison requires', 'A valid comparison needs'],
  [
    'The shared cap published and effective on',
    'The shared cap announced and effective on',
  ],
  ['three fixed booking options', 'three fixed booking alternatives'],
]
let paraphrases = 0
for (const [pattern, alt] of substitutions) {
  const selected = runs.filter((t) => t.request.question.includes(pattern))
  assert(selected.length > 0)
  for (const { request: q, output: o } of selected) {
    const edited = { ...q, question: q.question.replaceAll(pattern, alt) },
      next = plan(edited)
    check(edited, next.trace, next.output)
    for (const field of [
      'allocations_json',
      'unallocated_budget_usd',
      'decision_metrics_json',
      'comparisons_json',
    ])
      assert.deepEqual(next.output[field], o[field], q.case_id + ' ' + field)
    paraphrases++
  }
}
const pilotTests = runs
  .filter((t) => t.request.question.includes('rollout-ready creative'))
  .map((t) => t.output.comparisons_json.find((c) => c.status === 'proposed'))
assert.equal(
  new Set(pilotTests.map((x) => x.treatment)).size,
  pilotTests.length,
)
console.log(
  paraphrases +
    ' paraphrases preserved decisions and comparison details. ' +
    pilotTests.length +
    ' distinct pilot treatments.',
)
