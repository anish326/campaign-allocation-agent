const fs = require('fs'),
  assert = require('node:assert/strict')
const { get, requests } = require('./data'),
  { prepare, score } = require('./agent'),
  { contract, optimize } = require('./optimizer')
const reverse = (key) => (q, g) => g.forEach((x) => x[key].reverse())
const scenarios = {
  'reverse outcomes': reverse('o'),
  'reverse reviews': reverse('r'),
  'reverse limits': reverse('l'),
  'reverse all': (q, g) => ['o', 'r', 'l'].forEach((k) => reverse(k)(q, g)),
  'future outcome': (q, g) =>
    g.forEach((x) =>
      x.o.push({
        reported_on: '2099-01-01',
        event: q.success_event,
        count: 1e9,
      }),
    ),
  'future audit': (q, g) =>
    g.forEach((x) =>
      x.r.push({
        reported_on: '2099-01-01',
        metric: q.secondary_metric,
        numerator: 0,
        denominator: 1,
      }),
    ),
  'future approval': (q, g) =>
    g.forEach((x) =>
      x.l.push({
        reported_on: q.as_of,
        effective_on: '2099-01-01',
        max_spend_usd: 0,
      }),
    ),
  'conflicting outcomes': (q, g) =>
    g.forEach((x) =>
      x.o.push(
        ...x.o.map((o) => ({
          ...o,
          count: o.count === 1 ? 2 : 1,
          report_id: 'other',
        })),
      ),
    ),
  'conflicting audit': (q, g) =>
    g.forEach((x) =>
      x.r.push(
        ...x.r.map((r) => ({
          ...r,
          denominator: r.denominator + 1,
          report_id: 'other',
        })),
      ),
    ),
  'conflicting approval': (q, g) =>
    g.forEach((x) =>
      x.l.push(
        ...[10, 20].map((n) => ({
          reported_on: q.as_of,
          effective_on: q.as_of,
          limit_id: String(n),
          max_spend_usd: n,
        })),
      ),
    ),
  'missing creative': (q, g) =>
    g.forEach((x) => (x.a = { ...x.a, ad_copy: '', media_path: '' })),
  'unknown media': (q, g) =>
    g.forEach((x) => (x.a = { ...x.a, media_path: 'media/missing-asset.jpg' })),
  'lost campaign approval': (q, g) =>
    g.forEach((x) => (x.a = { ...x.a, ad_source: 'external' })),
  'zero local capacity': (q, g) => g.forEach((x) => (x.s.max_spend_usd = 0)),
  'quarter budget': (q) =>
    (q.budget_usd = String(Math.floor(+q.budget_usd / 4))),
  'one dollar budget': (q) => (q.budget_usd = '1'),
  'identical outcomes': (q, g) =>
    g.forEach((x) => x.o.push(...structuredClone(x.o))),
  'identical reviews': (q, g) =>
    g.forEach((x) => x.r.push(...structuredClone(x.r))),
  'half budget': (q) => (q.budget_usd = String(Math.floor(q.budget_usd / 2))),
  'no available budget': (q) => (q.budget_usd = '0'),
  'stricter guard': (q) =>
    (q.secondary_limit_pct = String(
      +q.secondary_limit_pct + (q.secondary_operator === '>=' ? 1 : -1),
    )),
  'market closed': (q, g) => g.forEach((x) => (x.s.eligible = 0)),
  'local ceiling': (q, g) => g.forEach((x) => (x.s.max_spend_usd = 1)),
  'outcomes withdrawn': (q, g) =>
    g.forEach((x) => (x.o = x.o.filter((o) => o.event !== q.success_event))),
  'audit unresolved': (q, g) =>
    g.forEach((x) =>
      x.r.forEach((y) => {
        if (y.metric === q.secondary_metric) y.numerator = null
      }),
    ),
  'settled zero': (q, g) =>
    g.forEach((x) =>
      x.o.forEach((y) => {
        if (y.event === q.success_event) y.count = 0
      }),
    ),
  'publication delayed': (q, g) =>
    g.forEach((x) => {
      x.o = x.o.filter(
        (y) => y.reported_on < q.as_of && y.event !== q.success_event,
      )
      x.r = []
    }),
  'ad approval withdrawn': (q, g) =>
    g.forEach((x) =>
      x.l.push({
        effective_on: q.as_of,
        reported_on: q.as_of,
        max_spend_usd: 0,
        remaining_capacity: 0,
        reason: 'No remaining stock',
      }),
    ),
  'one dollar shared room': (q) =>
    (q.question +=
      ' The shared cap published and effective on ' + q.as_of + ' is $1.'),
  'audit denominator missing': (q, g) =>
    g.forEach((x) => x.r.forEach((y) => (y.denominator = 0))),
}
function trial(q, raw) {
  const groups = Object.values(
    Object.groupBy(raw, (x) => x.s.scope_id + '/' + x.a.ad_id),
  )
  const cs = groups.map((g) =>
      score(
        q,
        g.map((x) => prepare(q, x)),
      ),
    ),
    rules = contract(q)
  const { picks, value } = optimize(rules, cs)
  const sum = picks.reduce((s, p) => s + p.amount, 0)
  assert(sum <= rules.ceiling)
  const used = {}
  for (const { c, amount } of picks) {
    assert(
      amount > 0 &&
        amount <= c.cap &&
        c.x.s.eligible &&
        !c.reason &&
        c.metric.secondary.meets_limit,
    )
    const s = c.x.s
    used[s.scope_id] = (used[s.scope_id] || 0) + amount
    assert(used[s.scope_id] <= (s.max_spend_usd ?? Infinity))
    if (c.fixed) assert.equal(amount, c.metric.booking_usd)
  }
  if (!rules.options) {
    let room = rules.ceiling,
      objective = 0,
      loads = {}
    for (const c of cs
      .filter((c) => !c.reason)
      .sort((a, b) => b.rank - a.rank)) {
      const s = c.x.s
      const amount = Math.min(
        room,
        c.cap,
        (s.max_spend_usd ?? Infinity) - (loads[s.scope_id] || 0),
      )
      if (c.fixed && amount < c.metric.booking_usd) continue
      objective += c.rank * (c.fixed ? 1 : amount)
      loads[s.scope_id] = (loads[s.scope_id] || 0) + amount
      room -= amount
      if (c.fixed || rules.exclusive || room === 0) break
    }
    assert(
      Math.abs(objective - value) < 1e-6,
      'optimizer differs from marginal bound',
    )
  }
  return {
    sum,
    picks,
    key: picks
      .map((p) => p.c.x.d.delivery_id + '=' + p.amount)
      .sort()
      .join(','),
  }
}
const stats = {},
  total = requests.length * Object.keys(scenarios).length
for (const original of requests) {
  const raw = get(original),
    base = trial(original, structuredClone(raw))
  const target = base.picks[0]?.c.x || raw.find((x) => x.s.eligible)
  for (const [name, mutate] of Object.entries(scenarios)) {
    const q = { ...original },
      copy = structuredClone(raw)
    const g = copy.filter(
      (x) => x.a.ad_id === target.a.ad_id && x.s.scope_id === target.s.scope_id,
    )
    mutate(q, g)
    const run = trial(q, copy)
    if (/^(reverse|identical|future)/.test(name))
      assert.equal(run.key, base.key, name + ' ' + q.case_id)
    if (
      /^(conflicting|missing creative|unknown media|lost campaign|zero local)/.test(
        name,
      )
    )
      assert(!run.picks.some((p) => g.includes(p.c.x)), name + ' ' + q.case_id)
    if (name === 'no available budget') assert.equal(run.sum, 0)
    if (name === 'one dollar shared room') assert(run.sum <= 1)
    if (
      [
        'market closed',
        'outcomes withdrawn',
        'settled zero',
        'publication delayed',
        'ad approval withdrawn',
        'audit denominator missing',
        'audit unresolved',
      ].includes(name) &&
      !(
        name === 'audit unresolved' &&
        q.question.includes('adjudicated') &&
        target.review?.denominator === 100
      )
    )
      assert(!run.picks.some((p) => g.includes(p.c.x)), name + ' ' + q.case_id)
    stats[name] = (stats[name] || 0) + Number(base.key !== run.key)
  }
}
const summary =
  total +
  ' counterfactual checks passed across ' +
  requests.length +
  ' requests.'
console.log(summary, stats)
fs.writeFileSync(
  'code/evaluation/stress.md',
  '# Sensitivity checks\n\n' +
    summary +
    '\n\nEach run changes one constraint or evidence condition in memory and replays scoring and optimization. Changes are measured against the unmodified allocation. An unchanged decision can be valid when a constraint is nonbinding. These are synthetic cases, excluded from the submitted CSV.\n\n|Condition|Runs|Changed decisions|\n|---|---:|---:|\n' +
    Object.entries(stats)
      .map(([k, v]) => '|' + k + '|' + requests.length + '|' + v + '|')
      .join('\n') +
    '\n',
)
