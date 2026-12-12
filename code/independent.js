// Second path. Read delivery snapshots directly from SQLite, without the planner's retrieval,
// metric selection, creative annotations, ranks, or optimizer.
const assert = require('node:assert/strict'),
  { DatabaseSync } = require('node:sqlite')
const sql = new DatabaseSync(':memory:')
for (const name of [
  'ads',
  'case_scopes',
  'delivery_report',
  'outcome_reports',
  'secondary_reports',
  'ad_limits',
  'ab_tests',
  'video_segment_metrics',
]) {
  sql.exec(
    "ATTACH DATABASE 'file:dataset/" + name + ".sqlite?mode=ro' AS src_" + name,
  )
}
sql.exec('PRAGMA query_only=ON')
const rows = sql.prepare(
  "SELECT * FROM case_scopes JOIN delivery_report USING(scope_id) JOIN ads USING(ad_id) WHERE case_id=? AND eligible=1 AND ad_source='campaign' AND delivery_date<=?",
)
const outcome = sql.prepare(
  "SELECT * FROM outcome_reports WHERE delivery_id=? AND event=? AND reported_on<=? AND COALESCE(measurement_definition,'') NOT LIKE 'Operational dashboard%' ORDER BY reported_on DESC, report_id ASC",
)
const review = sql.prepare(
  'SELECT * FROM secondary_reports WHERE delivery_id=? AND metric=? AND reported_on<=? ORDER BY reported_on DESC, report_id ASC',
)
const limit = sql.prepare(
  'SELECT * FROM ad_limits WHERE scope_id=? AND ad_id=? AND effective_on<=? AND reported_on<=? ORDER BY reported_on DESC,effective_on DESC, limit_id ASC',
)
const ab = sql.prepare(
  'SELECT * FROM ab_tests WHERE delivery_id=? AND reported_on<=?',
)
const windows = sql.prepare(
  'SELECT min(segment_start_ms) AS lo,max(segment_end_ms) AS hi FROM video_segment_metrics WHERE delivery_id=? AND reported_on<=?',
)
const tests = [
  [/football-season/, /football-season/],
  [/Battle Royale/, /battle-royale/],
  [/views-without/, /views-without/],
  [/sandbox publish walkthrough/, /designed-to-work/],
  [/Apple Watch close/, /apple-watch/],
  [/AirPods Max/, /airpods-max/],
  [/first app order browsing/, /app-exclusive/],
  [/early-access drop/, /early-access/],
  [/weekend retailer/, /festive-plans-2/],
  [/festive get/, /festive-plans-1/],
  [/capacity sizing/, /factory-roi/],
  [/infrastructure guide/, /factory-build/],
  [/QuietComfort/, /quietcomfort/],
  [/open-ear earbuds/, /sport-open/],
  [/Country Home/, /country-home/],
  [/Cozy Cottage/, /cozy-cottage/],
  [/Parbhani participating/, /parbhani/],
  [/Nashik parlour/, /nashik/],
  [/ownership breakdown/, /cost-ownership/],
  [/Provider-monitoring/, /spend-visibility/],
  [/served cocoa/, /-01.jpg/],
  [/both matcha/, /-02.jpg/],
  [/silent graphic/, /shushing/],
  [/Talent window/, /jeff/],
  [/white SKU display/, /on-and-off-field/],
  [/black SKU placement/, /monarch-work/],
  [/dark device hero/, /android-trade/],
  [/light silver/, /iphone-trade/],
  [/commuter-story/, /bars-15s/],
  [/flavor-first/, /bars-6s/],
  [/general engineering/, /platform-guide/],
  [/financial-services PDF/, /finserv/],
  [/dialogue teaser/, /review-agent/],
  [/work-session/, /demo-first/],
  [/model-check education/, /family-context/],
  [/Demonstration inventory/, /general/],
  [/test-flow explainer/, /share-a-payment/],
  [/reminder placement/, /without-code/],
  [/meal-planning/, /feeding-a-household/],
  [/pantry-restock/, /fiber-staples/],
]
const fileHashes = require('./assets.json')
const approvedFiles = new Map()
function mediaMatches(p) {
  if (!Object.hasOwn(fileHashes, p)) return false
  try {
    const name = 'dataset/' + p,
      stat = require('fs').statSync(name, { bigint: true })
    const version = [stat.size, stat.ctimeNs, stat.mtimeNs].join('/')
    if (approvedFiles.get(p) === version) return true
    const value = require('crypto')
      .createHash('sha256')
      .update(require('fs').readFileSync(name))
      .digest('hex')
    if (value !== fileHashes[p]) return false
    approvedFiles.set(p, version)
    return true
  } catch {
    return false
  }
}
function accepts(q, x, l) {
  if (!x.ad_copy?.trim() && !x.media_path) return false
  if (!x.media_path.split('\n').filter(Boolean).every(mediaMatches))
    return false
  const spec =
    q.question.match(/shipped creative to use ([^.]+)/)?.[1] || l?.reason || ''
  if (/production is locked/.test(q.question)) return false
  const rule = tests.find(([pattern]) => pattern.test(spec))
  if (rule) return rule[1].test(x.media_path)
  if (/scheduled-post preview/.test(spec))
    return (
      /scheduled[ -]post\s+preview/i.test(x.ad_copy) &&
      /check[\s-]*list/i.test(x.ad_copy) &&
      !/(no|without|skip|omit)\b.*check[\s-]*list/is.test(x.ad_copy)
    )
  if (/calendar-first/.test(spec))
    return (
      /\b(open|start)\s+(on |with )?(the )?calendar\b|\bcalendar[- ]first/i.test(
        x.ad_copy,
      ) && !/check[\s-]*list|preview.*calendar/is.test(x.ad_copy)
    )
  if (/caption-only placement/.test(spec))
    return (
      !x.media_path &&
      x.cta === 'Install Now' &&
      /pick[ -]?up[ -]time/i.test(x.ad_copy)
    )
  if (/Seattle mobile video/.test(spec)) return x.media_path.endsWith('.mp4')
  if (/direct-booking/.test(spec)) return x.cta === 'Book Now'
  if (/consideration page uses/.test(spec)) return x.cta === 'Learn More'
  if (/exactly one image/.test(spec)) return !x.media_path.includes('\n')
  if (/Swipe inventory/.test(spec)) return x.media_path.includes('\n')
  if (/Telugu body/.test(spec)) return /[\u0c00-\u0c7f]/.test(x.ad_copy)
  if (/English body/.test(spec)) return !/[\u0c00-\u0c7f]/.test(x.ad_copy)
  const { lo, hi } = windows.get(x.delivery_id, q.as_of)
  if (/4-second/.test(spec)) return hi > lo && hi - lo <= 4000
  if (/Publisher clearance/.test(spec)) return lo <= 5900 && hi >= 5900
  const cue = [
    [/training-story/, 1780],
    [/fit placement/, 33810],
    [/group-chat problem/, 1100],
    [/weekly shift/, 8980],
    [/unpriced bring/, 1800],
    [/price-led/, 8710],
    [/cast-led/, 100],
    [/Quick Share/, 9970],
    [/onboarding slot/, 3920],
    [/output-verification/, 11180],
  ].find(([re]) => re.test(spec))
  if (cue) return lo <= cue[1] && hi > cue[1]
  if (/Signed trafficking|shipped creative to use/.test(spec + q.question))
    throw Error('Unrecognized placement ' + spec)
  return true
}
function contradiction(list, fields) {
  const latest = list[0]
  return list
    .slice(1)
    .some(
      (r) =>
        r.reported_on === latest.reported_on &&
        r.effective_on === latest.effective_on &&
        fields.some((k) => r[k] !== latest[k]),
    )
}
function independent(q, o) {
  let t = q.question,
    d = q.as_of,
    source = new Map(o.evidence_refs_json.map((r) => [r.source_id, r.detail]))
  const options = []
  const groups = Object.groupBy(
    rows.all(q.case_id, d),
    (x) => x.ad_id + '/' + x.scope_id,
  )
  for (const [id, g] of Object.entries(groups)) {
    const x = g[0],
      l = limit.get(x.scope_id, x.ad_id, d, d),
      spec = l?.reason || ''
    const ambiguous =
      contradiction(limit.all(x.scope_id, x.ad_id, d, d), [
        'max_spend_usd',
        'remaining_capacity',
        'reason',
      ]) ||
      g.some(
        (z) =>
          contradiction(outcome.all(z.delivery_id, q.success_event, d), [
            'count',
            'stage',
            'settles_on',
            'measurement_definition',
          ]) ||
          contradiction(review.all(z.delivery_id, q.secondary_metric, d), [
            'numerator',
            'denominator',
            'window_days',
            'settles_on',
          ]) ||
          (q.secondary_metric === 'first_attempt_assigned_test_link_share' &&
            contradiction(
              review.all(z.delivery_id, 'live_mode_misrouting_rate', d),
              ['numerator', 'denominator', 'window_days', 'settles_on'],
            )),
      )
    if (ambiguous) continue
    let n = 0,
      den = 0,
      num = 0,
      spend = 0,
      pending = false,
      unsettled = false
    for (const z of g) {
      const a = outcome.get(z.delivery_id, q.success_event, d),
        b = review.get(z.delivery_id, q.secondary_metric, d)
      assert(
        source
          .get(a.report_id)
          ?.includes(
            z.delivery_id +
              ' ' +
              q.success_event +
              ' ' +
              (a.count ?? 'pending'),
          ),
        'qualifying citation',
      )
      assert(
        source
          .get(b.report_id)
          ?.includes(
            z.delivery_id +
              ' ' +
              q.secondary_metric +
              ' ' +
              (b.numerator ?? 'pending'),
          ),
        'audit citation',
      )
      if (a.count == null) pending = true
      if (b.numerator == null) unsettled = true
      n += a.count
      den += b.denominator
      num += b.numerator
      spend += Math.round(z.spend_usd * 100)
    }
    const arm = ab.get(x.delivery_id, d)
    if (arm) {
      const entry = o.comparisons_json.find(
        (c) => c.comparison_id === arm.comparison_id,
      )
      assert(
        entry?.finding.includes(
          x.delivery_id +
            ' $' +
            x.spend_usd +
            ' ' +
            (outcome.get(x.delivery_id, q.success_event, d).count ??
              'pending') +
            ' outcomes',
        ),
        'incorrect arm evidence',
      )
    }
    if (l)
      assert(
        source
          .get(l.limit_id)
          ?.includes(
            x.ad_id +
              ' ' +
              x.scope_id +
              ' $' +
              l.max_spend_usd +
              ' effective ' +
              l.effective_on,
          ),
        'incorrect limit citation',
      )
    const badAssignment =
      arm?.arm_id === 'arm_02' &&
      /unlinked roster|repeat shoppers|automatic audience expansion|legacy CRM/.test(
        arm.assignment_method,
      )
    if (unsettled && t.includes('adjudicated')) {
      num =
        +t.match(/records (\d+)/)[1] +
        den -
        Number(t.match(/(\d+) have been adjudicated/)[1])
      unsettled = false
    }
    const ratePass =
      q.secondary_operator === '>='
        ? num * 100 >= den * q.secondary_limit_pct
        : num * 100 <= den * q.secondary_limit_pct
    const live =
      q.secondary_metric !== 'first_attempt_assigned_test_link_share' ||
      review.get(x.delivery_id, 'live_mode_misrouting_rate', d)?.numerator === 0
    if (
      !live ||
      !ratePass ||
      !den ||
      unsettled ||
      pending ||
      badAssignment ||
      n < +(t.match(/(\d+) confirmed outcomes before/)?.[1] || 1) ||
      !accepts(q, x, l)
    )
      continue
    const block = /full block price|account finance/.test(spec)
    const cap = Math.min(
      +q.budget_usd,
      l?.remaining_capacity === 0 ? 0 : (l?.max_spend_usd ?? Infinity),
      x.max_spend_usd ?? Infinity,
    )
    const price = block ? l.max_spend_usd : spend / 100
    let units = block ? Math.floor((n * price * 100) / spend) : n
    const terms = [
      ...t.matchAll(/\$(\d+)(?: per qualifying unit)? for (ad_\d+)/g),
    ].find((m) => m[2] === x.ad_id)
    const unit =
      Number(
        spec.match(/Contribution is \$(\d+\.\d+)/)?.[1] ??
          terms?.[1] ??
          q.outcome_value_usd,
      ) - Number(q.incentive_cost_usd)
    const gain =
      q.objective === 'net_value'
        ? Math.round((unit * units - price) * 100) / 100
        : units
    if (gain > 0 && cap > 0 && (!block || price <= cap))
      options.push({
        id,
        scope: x.scope_id,
        market: x.region,
        bound: x.max_spend_usd ?? Infinity,
        cap,
        rate: block ? gain : gain / price,
        block,
      })
  }
  const actual = new Map(
    o.allocations_json.map((a) => [
      a.ad_variant_id + '/' + a.scope.scope_id,
      a.allocation_usd,
    ]),
  )
  assert.equal(actual.size, o.allocations_json.length)
  for (const [id, price] of actual)
    assert(
      options.some((z) => z.id === id && price <= z.cap),
      'independent eligibility ' + id,
    )
  if (t.includes('bundle overlaps')) {
    // Independent enumeration from the numeric clauses in the signed plan.
    const [singleText, rest] = t.split('Two-market bundle:')
    const singles = singleText
      .split(/(?:video|text): spend /)
      .slice(1)
      .map((piece) => {
        const [price, ad, count, base, bad] = piece
          .split('.')[0]
          .match(/\d+/g)
          .map(Number)
        return { price, ad, count, base, bad }
      })
    const [bundleText, totals] = rest.split('The bundle projects ')
    const bundle = bundleText.split(' and ').map((part, index) => {
      const [price, ad, count] = part.match(/\d+/g).map(Number)
      const [bad, base] = totals
        .split('.')[0]
        .split(' and ')
        [index].match(/\d+/g)
        .map(Number)
      return { price, ad, count, base, bad }
    })
    const local = Number(t.match(/(\d+)% uninstall cap/)?.[1] ?? 100)
    const sum = (list, k) => list.reduce((v, x) => v + x[k], 0)
    const approved = (p) =>
      options.find(
        (x) => Number(x.id.split('/')[0].slice(3)) === p.ad && p.price <= x.cap,
      )
    const feasible = [[], ...singles.map((x) => [x]), singles, bundle].filter(
      (list) =>
        sum(list, 'price') <= +q.budget_usd &&
        sum(list, 'bad') * 100 <= sum(list, 'base') * q.secondary_limit_pct &&
        list.every((p) => approved(p) && p.bad * 100 <= local * p.base),
    )
    const winner = feasible.sort(
      (a, b) =>
        sum(b, 'count') - sum(a, 'count') || sum(a, 'price') - sum(b, 'price'),
    )[0]
    assert.equal(actual.size, winner.length)
    for (const line of winner) {
      const id = approved(line).id
      assert.equal(actual.get(id), line.price)
      const m = o.decision_metrics_json.find(
        (m) => m.ad_variant_id + '/' + m.scope.scope_id === id,
      )
      assert.deepEqual(
        [m.projected_outcomes, m.projected_installs, m.projected_uninstalls],
        [line.count, line.base, line.bad],
      )
    }
    return
  }
  let room = Math.min(
    +q.budget_usd,
    ...[
      ...t.matchAll(
        /(?:shared|combined|collective) (?:cap|ceiling|limit)[^.$]*?([0-9]{4}-[0-9]{2}-[0-9]{2}) is \$(\d+)/gi,
      ),
    ]
      .filter((m) => m[1] <= d)
      .map((m) => +m[2]),
  )
  const used = {}
  for (const line of options.sort((a, b) => b.rate - a.rate)) {
    let want = Math.min(room, line.cap, line.bound - (used[line.scope] || 0))
    assert.equal(
      actual.get(line.id) || 0,
      want,
      'independent marginal optimum ' + line.id,
    )
    room = line.block ? 0 : room - want
    used[line.scope] = (used[line.scope] || 0) + want
  }
}
module.exports = independent
module.exports.accepts = accepts
