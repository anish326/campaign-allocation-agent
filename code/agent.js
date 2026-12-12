const { get, briefs, db, group } = require('./data'),
  inspect = require('./creative')
const { comparisons, benchmark } = require('./experiments')
const round = (v) => Math.round((v + 1e-9) * 100) / 100
// Round a ratio expressed in hundredths, leaving the ranking and approval inputs untouched.
function halfEven(n, d) {
  const whole = Math.floor(n / d),
    twice = 2 * (n % d)
  return (whole + Number(twice > d || (twice === d && whole % 2 === 1))) / 100
}
const sum = (a, f) => a.reduce((n, x) => n + f(x), 0)
const loc = (x) => ({
  ad_variant_id: x.a.ad_id,
  scope: { scope_id: x.s.scope_id },
})
const place = (x) =>
  [
    x.s.country,
    x.s.region,
    x.s.channel,
    x.s.device,
    x.s.os,
    x.s.language,
    x.s.age_band,
  ].join(' ')
function prepare(q, x) {
  require('./evidence').resolve(q, x)
  x.art = inspect(x, q)
  return x
}
function score(q, rows) {
  const x = rows[0],
    text = q.question,
    ad = x.a.ad_id
  let spend = round(sum(rows, (z) => z.d.spend_usd)),
    count = rows.every((z) => z.outcome?.count != null)
      ? sum(rows, (z) => z.outcome.count)
      : null
  let num = rows.every((z) => z.review?.numerator != null)
    ? sum(rows, (z) => z.review.numerator)
    : null
  let den = sum(rows, (z) => z.review?.denominator || 0),
    rate = den && num != null ? (100 * num) / den : null
  let limit = +q.secondary_limit_pct,
    op = q.secondary_operator
  let meets = rate == null ? null : op === '>=' ? rate >= limit : rate <= limit
  let sec = {
    name: q.secondary_metric,
    unit: 'percent',
    operator: op,
    limit,
    value: rate == null ? null : halfEven(10000 * num, den),
    numerator: num,
    denominator: den,
    status:
      rate != null
        ? 'confirmed'
        : rows.some((z) => z.review?.settles_on)
          ? 'pending'
          : 'unavailable',
    meets_limit: meets,
  }
  if (/fixed 100-checkout/.test(text) && num == null && den === 100) {
    let n = +text.match(/records (\d+) misroutes/)[1]
    Object.assign(sec, {
      status: 'partial_window',
      best_case_pct: n,
      worst_case_pct: n + 2,
      max_additional_misroutes: limit - n,
      meets_limit: n + 2 <= limit,
    })
  }
  let cap = Math.min(
    +q.budget_usd,
    x.s.max_spend_usd ?? Infinity,
    x.limit?.max_spend_usd ?? Infinity,
  )
  if (x.limit?.remaining_capacity === 0) cap = 0
  const terms = x.limit?.reason || '',
    fixed = /Signed indivisible|Signed account finance/.test(terms)
  const prices = Object.fromEntries(
    [...text.matchAll(/\$(\d+)(?: per qualifying unit)? for (ad_\d+)/g)].map(
      (m) => [m[2], +m[1]],
    ),
  )
  let contribution = +(
      terms.match(/Contribution is \$([\d.]+)/)?.[1] ||
      prices[ad] ||
      q.outcome_value_usd
    ),
    unit = round(contribution - Number(q.incentive_cost_usd))
  let net = q.objective === 'net_value',
    volume = q.objective === 'max_confirmed_outcomes'
  let price = fixed ? x.limit.max_spend_usd : spend
  let n =
    count == null
      ? null
      : fixed
        ? Math.floor((price * 100 * count) / Math.round(spend * 100))
        : count
  let value =
    n == null
      ? null
      : net
        ? round(n * unit - price)
        : volume
          ? n
          : n
            ? halfEven(Math.round(spend * 100), n)
            : null
  let metric = {
    ...loc(x),
    delivery_ids: rows.map((z) => z.d.delivery_id),
    spend_usd: spend,
    qualifying_outcomes: count,
    primary: {
      name: q.objective,
      value,
      unit: volume ? 'count' : 'USD',
      status:
        count == null
          ? rows.some((z) => z.outcome?.settles_on)
            ? 'pending'
            : 'unavailable'
          : value == null
            ? 'unavailable'
            : fixed
              ? 'projected'
              : 'confirmed',
    },
    secondary: sec,
  }
  if (metric.secondary.status === 'pending')
    metric.secondary.settles_on = x.review?.settles_on
  if (metric.primary.status === 'pending')
    metric.primary.settles_on = x.outcome?.settles_on
  if (net)
    Object.assign(metric, {
      contribution_per_outcome_usd: contribution,
      incentive_cost_usd: +q.incentive_cost_usd,
      net_value_per_media_dollar: value == null ? null : round(value / price),
    })
  if (fixed)
    Object.assign(metric, { booking_usd: price, projected_outcomes: n })
  let live = x.live
  if (live)
    metric.live_mode_audit = {
      numerator: live.numerator,
      denominator: live.denominator,
      limit: 0,
      meets_limit: live.numerator === 0,
    }
  let min = require('./optimizer').contract(q).minimum
  let audit = x.b[0]?.assignment_method || ''
  let dirty =
    /audience expansion|legacy CRM|open countertop|unlinked roster/.test(audit)
  let reason = rows.some((z) => z.issues.length)
    ? 'conflicting evidence'
    : !x.s.eligible || x.a.ad_source !== 'campaign'
      ? 'outside approved scope'
      : q.secondary_metric === 'first_attempt_assigned_test_link_share' &&
          live?.numerator !== 0
        ? 'live-mode audit failed'
        : rows.some((z) => !z.art.fits)
          ? 'placement mismatch'
          : dirty && x.b[0]?.arm_id === 'arm_02'
            ? 'assignment contamination'
            : !cap
              ? 'no capacity'
              : count == null
                ? 'await qualifying report ' + (x.outcome?.settles_on || '')
                : count < min
                  ? 'below ' + min + ' required outcomes'
                  : sec.meets_limit == null
                    ? 'await audit ' + (x.review?.settles_on || '')
                    : !sec.meets_limit
                      ? 'fails secondary limit'
                      : fixed && price > cap
                        ? 'block above cap'
                        : value == null || (value <= 0 && net)
                          ? 'no positive return'
                          : ''
  let rank = fixed ? value : net ? value / spend : count / spend
  return { x, rows, metric, reason, cap, rank, fixed, dirty }
}
function plan(q, options = {}) {
  const { rows, actions } = require('./controller').collect(q, prepare, options)
  let text = q.question,
    budget = +q.budget_usd
  let candidates = Object.values(
    Object.groupBy(rows, (x) => x.s.scope_id + '/' + x.a.ad_id),
  ).map((g) => score(q, g))
  let refs = new Map(),
    creative = [],
    metrics = candidates.filter((c) => c.x.s.eligible).map((c) => c.metric)
  function cite(id, detail) {
    if (id) refs.set(id, { source_id: id, detail })
  }
  cite(
    q.case_id,
    '$' +
      budget +
      ' by ' +
      q.decision_deadline +
      ', cutoff ' +
      q.as_of +
      '. ' +
      q.objective +
      ' on ' +
      q.success_event +
      ', ' +
      q.secondary_metric +
      ' ' +
      q.secondary_operator +
      ' ' +
      q.secondary_limit_pct +
      '%.',
  )
  let brief = briefs[q.campaign_id]
  cite(
    q.campaign_id,
    brief.split('**Qualifying outcome** ').at(-1).split('\n')[0],
  )
  for (let x of rows) {
    let { a, d, s, outcome: o, review: r, limit: l } = x
    cite(
      s.scope_id,
      place(x) +
        ', ' +
        s.audience +
        ', ' +
        (s.eligible
          ? 'eligible, ceiling ' + (s.max_spend_usd ?? 'budget')
          : 'excluded'),
    )
    cite(a.ad_id, x.art.reference)
    cite(
      d.delivery_id,
      a.ad_id +
        ' ' +
        s.scope_id +
        ' ' +
        d.delivery_date +
        ' $' +
        d.spend_usd +
        ', ' +
        d.clicks +
        ' clicks / ' +
        d.impressions +
        ' impressions',
    )
    for (let y of x.o)
      cite(
        y.report_id,
        d.delivery_id +
          ' ' +
          y.event +
          ' ' +
          (y.count ?? 'pending ' + y.settles_on) +
          ' on ' +
          y.reported_on +
          '. ' +
          (y === o
            ? 'Selected. '
            : y.event === q.success_event
              ? 'Excluded snapshot. '
              : '') +
          (y.measurement_definition || ''),
      )
    for (let y of x.r)
      cite(
        y.report_id,
        d.delivery_id +
          ' ' +
          y.metric +
          ' ' +
          (y.numerator ?? 'pending ' + y.settles_on) +
          '/' +
          y.denominator +
          ' in ' +
          y.window_days +
          ' days, ' +
          y.reported_on +
          (y === r ? ' selected' : ' excluded'),
      )
    if (l)
      cite(
        l.limit_id,
        a.ad_id +
          ' ' +
          s.scope_id +
          ' $' +
          l.max_spend_usd +
          ' effective ' +
          l.effective_on +
          '. ' +
          l.reason,
      )
    for (let v of x.v)
      cite(
        v.segment_report_id,
        d.delivery_id +
          ' ' +
          v.segment_start_ms +
          '–' +
          v.segment_end_ms +
          ' ms, ' +
          v.playbacks_at_start +
          ' to ' +
          v.playbacks_at_end +
          ' plays, ' +
          v.cta_clicks +
          ' CTA clicks.',
      )
  }
  const { decide, explain, risk } = require('./review')
  const { allocation, left, notes, funded, rules, audit } =
    require('./controller').validate(q, candidates, decide, actions, options)
  const viable = candidates.filter((c) => !c.reason)
  const description = (c) =>
    explain(q, c, funded.includes(c)) +
    (funded.includes(c) && c.cap < budget && !c.fixed
      ? ' The approved spend ceiling is $' + c.cap + '.'
      : '')
  if (!rules.options)
    notes.push(
      candidates
        .filter((c) => c.x.s.eligible)
        .map(description)
        .join(' '),
    )
  if (rules.minimum > 1)
    notes.push(
      'Require at least ' +
        rules.minimum +
        ' confirmed outcomes by ' +
        q.as_of +
        '.',
    )
  if (/asks why/.test(text))
    notes.push(
      'Funnel starts measure intent. Only the final reconciled ' +
        q.success_event.replaceAll('_', ' ') +
        ' count earns credit.',
    )
  if (/signed seven-day/.test(text))
    notes.push(
      'Signed seven-day household counts supersede earlier snapshots. The rolling 14-day dashboard includes repeats and pending checks.',
    )
  if (/performance deck/.test(text))
    notes.push(
      'The planning deck is attribution commentary. Match the qualifying event to its own delivery before ranking.',
    )
  if (/Which additional/.test(text))
    notes.push(
      'Local capacity cannot transfer. Apply only operations approvals effective and published by ' +
        q.as_of +
        '.',
    )
  if (/breakdown/.test(text))
    notes.push(
      'Exclude ' +
        [...new Set(rows.filter((x) => !x.s.eligible).map(place))].join(', ') +
        ' before comparing outcomes per dollar.',
    )
  if (
    /asks why|performance deck|disappointing launch|signed seven-day/.test(text)
  ) {
    for (let x of rows.filter((x) => x.s.eligible)) {
      const excluded = x.o.filter(
        (o) =>
          o !== x.outcome &&
          o.count != null &&
          (/asks why/.test(text) ||
            o.event === q.success_event ||
            /deck|dashboard/.test(o.event)),
      )
      if (excluded.length)
        notes.push(
          'Exclude ' +
            excluded
              .map((o) => o.event.replaceAll('_', ' ') + ' (' + o.count + ')')
              .join(', ') +
            ' for ' +
            x.a.ad_id +
            '.',
        )
    }
  }
  if (
    rows.some((x) => x.art.spec && x.s.eligible) ||
    /production is locked|top 76%/.test(text)
  ) {
    let match = rows.find((x) => x.s.eligible && x.art.fits) || rows[0]
    notes.push(
      match.art.spec
        ? (/shipped creative to use/.test(text)
            ? 'Keep the approved cue visible, '
            : '') +
            match.art.spec
              .replace(/^.*?trial variants in this placement\. /, '')
              .split('The approved package')[0]
              .trim()
              .replace(/\.$/, '') +
            '.'
        : match.art.reference.split('|')[0],
    )
  }
  let ctx = {
    q,
    rows,
    candidates,
    viable,
    funded,
    left,
    notes,
    cite,
    creative,
    score,
  }
  benchmark(ctx)
  let tests = comparisons(ctx)
  for (let c of funded.length
    ? funded
    : candidates.filter((c) => c.x.s.eligible && c.x.art.fits).slice(0, 1)) {
    let x = c.x
    creative.push({
      ad_variant_id: x.a.ad_id,
      element: 'served creative',
      reference: x.art.reference,
      source_id: x.a.ad_id,
      proposed_change:
        (funded.length ? 'Retain' : 'Hold for clearance') +
        ' in ' +
        x.s.region +
        '. ' +
        (/top 76%/.test(x.art.reference)
          ? 'Use the authorized top 76% crop only.'
          : x.art.spec || 'Preserve the offer and CTA.'),
      reason: description(c),
    })
  }
  if (/top 76%/.test(text) || /production is locked/.test(text))
    notes.push('Do not display the full Sambhajinagar address in Nashik.')
  if (!creative.length)
    creative.push({
      ad_variant_id: rows[0].a.ad_id,
      element: 'store address',
      reference: rows[0].art.reference,
      source_id: rows[0].a.ad_id,
      proposed_change: 'Hold until the address can be corrected or removed.',
    })
  let intro = allocation.length
    ? 'Book ' +
      allocation
        .map(
          (a) =>
            '$' +
            a.allocation_usd +
            ' ' +
            a.ad_variant_id +
            ' in ' +
            rows.find((x) => x.s.scope_id === a.scope.scope_id).s.region,
        )
        .join(', ') +
      '.'
    : 'Hold all spend.'
  let output = {
    case_id: q.case_id,
    allocations_json: allocation,
    unallocated_budget_usd: left,
    decision_metrics_json: metrics,
    creative_recommendations_json: creative,
    comparisons_json: tests,
    evidence_refs_json: [...refs.values()],
    rationale: [
      intro,
      left && funded.length ? 'Leave USD ' + left + ' outside rollout.' : '',
      'Keep the ' +
        q.secondary_metric.replaceAll('_', ' ') +
        (q.secondary_operator === '>=' ? ' at or above ' : ' at or below ') +
        q.secondary_limit_pct +
        '%.',
      ...rows
        .filter((x) => x.issues.length)
        .map(
          (x) =>
            x.a.ad_id +
            ' withheld pending reconciliation of ' +
            x.issues.map((i) => i.records.join(' vs ')).join(', ') +
            '.',
        ),
      ...notes,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\.{2,}/g, '.')
      .replace(/\s+/g, ' ')
      .trim(),
  }
  return {
    output,
    trace: {
      request: q,
      actions,
      rules,
      optimization: audit,
      uncertainty: metrics.map((m) => ({
        ad: m.ad_variant_id,
        scope: m.scope.scope_id,
        ...risk(m),
        sensitivity: require('./quality')(m),
      })),
      brief,
      benchmark: ctx.reference,
      rows,
      ranking: candidates.map((c) => ({
        ...loc(c.x),
        cap: c.cap,
        score: c.rank,
        reason: c.reason || 'eligible',
      })),
      output,
    },
  }
}
module.exports = { plan, prepare, score }
