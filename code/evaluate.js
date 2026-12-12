const fs = require('node:fs'),
  assert = require('node:assert/strict')
const { requests, samples, db, briefs, csv, get } = require('./data')
const { plan } = require('./agent')
const folder = 'code/evaluation/'
const key = (a) => a.ad_variant_id + '/' + a.scope.scope_id
const total = (xs, f) => xs.reduce((s, x) => s + f(x), 0)
const latest = (xs) =>
  xs
    .slice()
    .sort(
      (x, y) =>
        y.reported_on.localeCompare(x.reported_on) ||
        String(y.effective_on).localeCompare(String(x.effective_on)),
    )[0]
const close = (a, b) =>
  assert(a != null && Math.abs(a - b) < 0.00501, 'arithmetic ' + a + ' vs ' + b)
function check(q, t, o) {
  require('./independent')(q, o)
  assert.deepEqual(t.output, o, 'CSV differs from trace')
  assert.equal(t.brief, briefs[q.campaign_id])
  assert.deepEqual(t.request, q)
  const refs = new Set(o.evidence_refs_json.map((r) => r.source_id))
  let valid = new Set([
    q.case_id,
    q.campaign_id,
    ...db.ads
      .filter((a) => a.campaign_id === q.campaign_id)
      .map((a) => a.ad_id),
  ])
  const required = (id) => assert(refs.has(id), 'missing evidence ' + id)
  let expected = get(q)
  require('./claims')(q, expected, t, o)
  assert.deepEqual(
    t.rows.map((x) => x.d.delivery_id),
    expected.map((x) => x.d.delivery_id),
  )
  if (t.benchmark) {
    let { d, s, evidence } = t.benchmark
    assert(q.question.includes(d.delivery_id) && d.delivery_date <= q.as_of)
    valid.add(d.delivery_id)
    valid.add(s.scope_id)
    for (let e of evidence) {
      assert(e.reported_on <= q.as_of)
      valid.add(e.report_id)
    }
  }
  for (let x of t.rows) {
    let { s, d, a } = x
    assert(
      s.case_id === q.case_id &&
        s.scope_id === d.scope_id &&
        a.ad_id === d.ad_id &&
        d.delivery_date <= q.as_of,
    )
    for (let id of [s.scope_id, d.delivery_id, a.ad_id]) {
      valid.add(id)
      required(id)
    }
    for (let y of [...x.o, ...x.r, ...x.b, ...x.l, ...x.v]) {
      assert(
        y.reported_on <= q.as_of &&
          (!y.effective_on || y.effective_on <= q.as_of),
        'cutoff',
      )
      valid.add(
        y.report_id || y.comparison_id || y.limit_id || y.segment_report_id,
      )
    }
    if (x.limit) required(x.limit.limit_id)
    if (x.v.length && x.art.reference.match(/(\d+\.\d+)s/)) {
      let ms = Number(x.art.reference.match(/(\d+\.\d+)s/)[1]) * 1000
      if (x.art.spec)
        assert(
          x.v.some((v) => v.segment_start_ms <= ms && ms <= v.segment_end_ms),
          'visual cue outside playback',
        )
    }
  }
  for (let id of refs) assert(valid.has(id), 'unknown source ' + id)
  for (let c of o.creative_recommendations_json) {
    required(c.source_id)
    assert(c.proposed_change && c.reference && c.element)
  }
  const candidates = []
  const groups = Object.groupBy(
    expected.filter((x) => x.s.eligible),
    (x) => x.a.ad_id + '/' + x.s.scope_id,
  )
  assert.equal(Object.keys(groups).length, o.decision_metrics_json.length)
  for (let [id, g] of Object.entries(groups)) {
    let m = o.decision_metrics_json.find((m) => key(m) === id)
    const traced = g.map((x) =>
      t.rows.find((z) => z.d.delivery_id === x.d.delivery_id),
    )
    for (const [i, z] of traced.entries()) {
      assert.equal(
        JSON.stringify(z.a),
        JSON.stringify(g[i].a),
        'catalog mismatch',
      )
      assert.equal(
        JSON.stringify(z.o),
        JSON.stringify(g[i].o),
        'outcome records differ',
      )
      assert.equal(
        JSON.stringify(z.r),
        JSON.stringify(g[i].r),
        'secondary records differ',
      )
      assert.equal(
        JSON.stringify(z.l),
        JSON.stringify(g[i].l),
        'approval records differ',
      )
    }
    if (traced.some((z) => z.issues?.length)) {
      assert(!o.allocations_json.some((a) => key(a) === id), 'funded conflict')
      continue
    }
    let rs = g.map((x) =>
      latest(x.r.filter((r) => r.metric === q.secondary_metric)),
    )
    let os = g.map((x) =>
      latest(
        x.o.filter(
          (y) =>
            y.event === q.success_event &&
            (!q.question.includes('signed seven-day') ||
              /Signed seven-day/.test(y.measurement_definition)),
        ),
      ),
    )
    for (let r of [...rs, ...os]) if (r) required(r.report_id)
    let spend = total(g, (x) => x.d.spend_usd),
      n = os.every((x) => x?.count != null) ? total(os, (x) => x.count) : null
    close(m.spend_usd, spend)
    assert.equal(m.qualifying_outcomes, n)
    let den = total(rs, (r) => r.denominator),
      num = rs.some((r) => r.numerator == null)
        ? null
        : total(rs, (r) => r.numerator)
    assert.equal(m.secondary.denominator, den)
    assert.equal(m.secondary.numerator, num)
    assert.equal(m.secondary.name, q.secondary_metric)
    assert.equal(m.secondary.operator, q.secondary_operator)
    assert.equal(m.secondary.limit, +q.secondary_limit_pct)
    assert.equal(m.primary.name, q.objective)
    if (q.objective === 'net_value')
      assert.equal(m.incentive_cost_usd, Number(q.incentive_cost_usd))
    let ok =
      num == null || !den
        ? null
        : q.secondary_operator === '>='
          ? 100 * num >= den * q.secondary_limit_pct
          : 100 * num <= den * q.secondary_limit_pct
    if (num != null && den) close(m.secondary.value, (num * 100) / den)
    else assert.equal(m.secondary.value, null)
    if (num == null && q.question.includes('fixed 100-checkout')) {
      let worst = Number(q.question.match(/records (\d+) misroutes/)[1]) + 2
      assert.equal(m.secondary.worst_case_pct, worst)
      ok = worst <= +q.secondary_limit_pct
    }
    assert.equal(m.secondary.meets_limit, ok)
    let x = g[0],
      l = latest(x.l),
      block = /Signed (indivisible|account finance)/.test(l?.reason)
    if (q.objective === 'net_value') {
      const signed = l?.reason.match(/Contribution is \$(\d+\.\d+)/)?.[1]
      const unit = [
        ...q.question.matchAll(
          /\$(\d+)(?: per qualifying unit)? for (ad_\d+)/g,
        ),
      ].find((z) => z[2] === x.a.ad_id)?.[1]
      assert.equal(
        m.contribution_per_outcome_usd,
        +(signed ?? unit ?? q.outcome_value_usd),
      )
    }
    let price = block ? l.max_spend_usd : spend
    let k = block ? Math.floor((n * price) / spend + 1e-8) : n
    if (block) {
      assert.equal(m.projected_outcomes, k)
      assert.equal(m.booking_usd, price)
    }
    let value =
      q.objective === 'cost_per_outcome'
        ? k
          ? price / k
          : null
        : q.objective === 'net_value'
          ? k == null
            ? null
            : k *
                (m.contribution_per_outcome_usd -
                  Number(q.incentive_cost_usd)) -
              price
          : k
    if (value == null) assert.equal(m.primary.value, null)
    else close(m.primary.value, value)
    let cap = Math.min(
      l?.max_spend_usd ?? Infinity,
      x.s.max_spend_usd ?? Infinity,
      +q.budget_usd,
    )
    let spent = total(
      o.allocations_json.filter((a) => key(a) === id),
      (a) => a.allocation_usd,
    )
    let art = t.rows.find((z) => z.d.delivery_id === x.d.delivery_id).art
    if (spent) {
      assert(art.status === 'verified', 'missing verification')
      assert(
        require('./independent').accepts(q, { ...x.a, ...x.d }, l),
        'creative contract',
      )
    }
    let allow =
      ok &&
      art.fits &&
      n >= +(q.question.match(/at least (\d+) confirmed/)?.[1] || 1) &&
      value > 0 &&
      cap > 0 &&
      (!block || price <= cap) &&
      (!m.live_mode_audit || m.live_mode_audit.numerator === 0)
    if (spent) {
      assert(
        allow && spent <= cap && x.a.ad_source === 'campaign',
        'eligibility or limit',
      )
      if (block) assert.equal(spent, price)
    }
    if (allow)
      candidates.push({
        id,
        spent,
        cap,
        scope: x.s,
        rank: block
          ? value
          : q.objective === 'net_value'
            ? value / spend
            : n / spend,
      })
  }
  let cost = total(o.allocations_json, (a) => a.allocation_usd)
  assert.equal(cost + o.unallocated_budget_usd, +q.budget_usd)
  assert(
    o.unallocated_budget_usd >= 0 &&
      o.allocations_json.every((a) => groups[key(a)] && a.allocation_usd > 0),
  )
  for (let [s, aa] of Object.entries(
    Object.groupBy(o.allocations_json, (a) => a.scope.scope_id),
  )) {
    let cap = expected.find((x) => x.s.scope_id === s).s.max_spend_usd
    assert(cap == null || total(aa, (a) => a.allocation_usd) <= cap)
  }
  const shared = Number(
    [
      ...q.question.matchAll(
        /(?:cap|ceiling|limit) [^.$]*?(\d{4}-\d\d-\d\d) (?:is|was) \$(\d+)/gi,
      ),
    ]
      .filter((m) => m[1] <= q.as_of)
      .sort((a, b) => a[1].localeCompare(b[1]))
      .at(-1)?.[2] ?? q.budget_usd,
  )
  assert(cost <= shared)
  if (!q.question.includes('bundle overlaps')) {
    let remaining = Math.min(shared, +q.budget_usd),
      byScope = {}
    for (let c of candidates.sort((a, b) => b.rank - a.rank)) {
      let id = c.scope.scope_id,
        prior = byScope[id] || 0
      let target = Math.min(
        remaining,
        c.cap,
        (c.scope.max_spend_usd ?? Infinity) - prior,
      )
      assert.equal(c.spent, target, 'rank/cap ' + c.id)
      remaining -= target
      byScope[id] = prior + target
      if (o.decision_metrics_json.some((m) => m.booking_usd)) remaining = 0
    }
  }
  for (let ab of expected.flatMap((x) => x.b)) {
    let test = o.comparisons_json.find(
      (y) => y.comparison_id === ab.comparison_id,
    )
    assert(
      test &&
        test.arms.includes(ab.arm_id) &&
        test.finding.includes(ab.delivery_id),
    )
    required(ab.comparison_id)
  }
  for (let test of o.comparisons_json) {
    assert(
      test.arms.length === 2 && test.varied.length && test.held_fixed.length,
    )
    if (test.status === 'proposed') {
      assert(
        test.decision_rule.includes(q.secondary_metric) &&
          test.varied.length === 1,
      )
      if (test.estimated_cost_usd) {
        assert.equal(test.available_for_test_usd, o.unallocated_budget_usd)
        assert.equal(
          test.estimated_cost_usd,
          2 * test.media_per_arm_usd + test.setup_fee_usd,
        )
        assert.equal(
          test.fits_budget,
          test.estimated_cost_usd <= o.unallocated_budget_usd,
        )
        if (test.start_date) {
          assert.equal(
            test.fits_inventory,
            test.available_per_arm >= test.sample_size_per_arm,
          )
          let days =
            Math.ceil(test.sample_size_per_arm / test.daily_capacity_per_arm) +
            test.reporting_days
          assert.equal(
            test.fits_deadline,
            Date.parse(test.result_deadline) - Date.parse(test.start_date) >=
              86400000 * days,
          )
        }
      }
    }
  }
  return (
    refs.size +
    ' sources, ' +
    Object.keys(groups).length +
    ' placement metrics, ' +
    o.comparisons_json.length +
    ' comparisons. ' +
    o.rationale
  )
}
function evaluate() {
  let file = fs.readFileSync('output.csv', 'utf8')
  assert(
    !file.includes('\r') &&
      file.split('\n')[0] ===
        fs.readFileSync('dataset/output.csv', 'utf8').trim(),
  )
  const output = csv('output.csv'),
    traces = fs
      .readFileSync(folder + 'traces.jsonl', 'utf8')
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
  assert.equal(output.length, 500)
  assert.equal(traces.length, 500)
  assert.deepEqual(
    output.map((o) => o.case_id),
    requests.map((q) => q.case_id),
  )
  let examples = csv('dataset/sample_output.csv')
  let canonical = (a) =>
    a
      .map((x) => key(x) + '/' + x.allocation_usd)
      .sort()
      .join(',')
  let matches = 0,
    metricValues = 0,
    proposed = 0,
    analyzed = 0
  for (const q of samples) {
    const example = examples.find((r) => r.case_id === q.case_id),
      o = plan(q).output
    if (
      canonical(o.allocations_json) ===
        canonical(JSON.parse(example.allocations_json)) &&
      o.unallocated_budget_usd === +example.unallocated_budget_usd
    )
      matches++
    for (const m of JSON.parse(example.decision_metrics_json)) {
      const got = o.decision_metrics_json.find((z) => key(z) === key(m))
      for (const k of ['primary', 'secondary']) {
        for (const f of ['value', 'status', 'meets_limit'])
          if (f in m[k])
            assert.equal(got[k][f], m[k][f], q.case_id + ' ' + key(m) + ' ' + f)
        metricValues++
      }
    }
    for (const kind of ['proposed', 'analyzed']) {
      const want = JSON.parse(example.comparisons_json).filter(
        (c) => c.status === kind,
      )
      const found = o.comparisons_json.filter((c) => c.status === kind)
      assert.equal(
        found.length,
        want.length,
        q.case_id + ' comparison coverage',
      )
      for (const test of want) {
        if (kind === 'proposed') proposed++
        else analyzed++
        if (test.estimated_cost_usd != null)
          assert.equal(found[0].estimated_cost_usd, test.estimated_cost_usd)
      }
    }
  }
  let errors = []
  let lines = output.map((o, i) => {
    for (let k of Object.keys(o))
      if (k.endsWith('_json')) {
        o[k] = JSON.parse(o[k])
        assert(
          Array.isArray(o[k]) &&
            o[k].every((x) => x && typeof x === 'object' && !Array.isArray(x)),
        )
      }
    o.unallocated_budget_usd = +o.unallocated_budget_usd
    try {
      return (
        '- **' + o.case_id + ' PASS** — ' + check(requests[i], traces[i], o)
      )
    } catch (e) {
      errors.push(o.case_id + ' ' + e.message)
      return '- **' + o.case_id + ' REVIEW** — ' + e.message
    }
  })
  let summary =
    matches +
    '/' +
    samples.length +
    ' worked allocations matched. ' +
    metricValues +
    ' sample metric values matched. Comparison counts matched for ' +
    proposed +
    ' proposed and ' +
    analyzed +
    ' analyzed tests. ' +
    (500 - errors.length) +
    '/500 scored plans passed local checks.'
  console.log(summary, errors.slice(0, 10))
  fs.writeFileSync(
    folder + 'evaluation.md',
    '# Campaign decision audit\n\n' +
      summary +
      '\n\nChecks cover trace agreement, dates, source membership, arm coverage, qualifying counts, weighted rates, booking math, spend order, limits, test feasibility and playback bounds. A second SQLite reader independently checks qualifying and secondary citations, current approvals, archive-based creative eligibility and marginal allocation. Artwork semantics and causal interpretation remain review judgments. Passing is not a prediction of the external score.\n\n' +
      lines.join('\n\n') +
      '\n',
  )
  fs.writeFileSync(
    folder + 'usage_report.md',
    '# Full scored run\n\n500 requests. Deterministic Node.js and SQLite processing with local creative annotations. No model provider or model was invoked during inference or evaluation.\n\n|Provider / model|Calls|Input tokens|Output tokens|Total tokens|Tokens/request|Total USD|USD/request|\n|---|---:|---:|---:|---:|---:|---:|---:|\n|None (overall)|0|0|0|0|0|0.00|0.00|\n\nDevelopment assistance including visual annotation is outside the scored run. Local hardware costs are excluded.\n',
  )
  if (errors.length || matches !== samples.length) process.exitCode = 1
}
module.exports = { evaluate, check }
if (require.main === module) evaluate()
