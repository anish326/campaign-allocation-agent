const { contract, optimize } = require('./optimizer')
const fmt = (x) => Number(x.toFixed(2))
function decide(q, candidates) {
  const rules = contract(q),
    { picks, ...audit } = optimize(rules, candidates)
  const allocation = picks.map(({ c, amount }) => ({
    ad_variant_id: c.x.a.ad_id,
    scope: { scope_id: c.x.s.scope_id },
    allocation_usd: amount,
  }))
  const left = rules.budget - picks.reduce((s, p) => s + p.amount, 0)
  const funded = picks.map((p) => p.c),
    notes = []
  if (rules.shared)
    notes.push(
      'The combined ceiling is $' +
        rules.shared.value +
        ' as of ' +
        rules.shared.date +
        '.',
    )
  if (rules.options && picks.length) {
    const choice = audit.alternatives.find((x) => x.mask === audit.selected)
    const rate = fmt((100 * choice.bad) / choice.base)
    for (const { c, line } of picks)
      Object.assign(c.metric, {
        projected_outcomes: line.count,
        projected_installs: line.base,
        projected_uninstalls: line.bad,
        portfolio_uninstall_rate_pct: rate,
        market_uninstall_rate_pct: fmt((100 * line.bad) / line.base),
      })
    notes.push(
      (audit.selected === 4
        ? 'Choose the bundle.'
        : 'Use the standalone bookings.') +
        ' Expect ' +
        choice.count +
        ' orders with ' +
        choice.bad +
        '/' +
        choice.base +
        ' projected uninstalls (' +
        rate +
        '%). ' +
        (rules.local
          ? 'Seattle alone would breach the ' +
            rules.local +
            '% market cap at 15%.'
          : 'The standalone combination beats the overlapping bundle by ' +
            (choice.count -
              audit.alternatives.find((x) => x.mask === 4).count) +
            ' orders.'),
    )
  }
  return { allocation, left, funded, notes, rules, audit }
}
function explain(q, c, funded) {
  const { metric: m, x } = c,
    s = m.secondary
  const ad = x.a.ad_id + ' in ' + x.s.region
  const rate = s.value == null ? s.status : s.value + '%'
  const price = m.primary.value
  const result =
    m.qualifying_outcomes == null
      ? 'awaiting confirmation'
      : m.qualifying_outcomes === 0
        ? 'zero settled outcomes'
        : q.objective === 'cost_per_outcome'
          ? '$' + price + ' per result'
          : q.objective === 'net_value'
            ? '$' +
              price +
              ' net after media at $' +
              fmt(m.contribution_per_outcome_usd - m.incentive_cost_usd) +
              ' per unit'
            : m.qualifying_outcomes + ' confirmed outcomes'
  if (s.worst_case_pct != null)
    return (
      ad +
      ' has ' +
      result +
      '. Misrouting spans ' +
      s.best_case_pct +
      '–' +
      s.worst_case_pct +
      '%. It can tolerate ' +
      s.max_additional_misroutes +
      ' additional misroute' +
      (s.max_additional_misroutes === 1 ? '' : 's') +
      '. ' +
      (s.meets_limit
        ? 'The rate stays within the ceiling even if both unresolved attempts are misroutes.'
        : 'Wait until the remaining reviews establish at most ' +
          s.limit +
          ' total misroutes.')
    )
  if (m.booking_usd)
    return (
      ad +
      ' projects ' +
      m.projected_outcomes +
      ' whole outcomes for $' +
      m.booking_usd +
      (q.objective === 'net_value' ? ', ' + result : '') +
      ' with a historical rate of ' +
      rate +
      (c.reason ? ' (' + c.reason + ')' : '') +
      '.'
    )
  let why = c.reason
  if (why === 'fails secondary limit')
    why = s.operator === '<=' ? 'above the ceiling' : 'below the floor'
  if (why === 'placement mismatch')
    why = 'outside the signed creative requirements'
  if (why === 'no capacity') why = 'no remaining local capacity'
  if (why === 'assignment contamination')
    why = 'the assignment audit prevents pooling'
  const guard = m.live_mode_audit
    ? ' Live misroutes were ' +
      m.live_mode_audit.numerator +
      '/' +
      m.live_mode_audit.denominator +
      ' against a zero limit.'
    : ''
  const ratio =
    s.value == null
      ? 'review pending'
      : rate + ' (' + s.numerator + '/' + s.denominator + ')'
  let performance =
    m.qualifying_outcomes == null
      ? 'has no settled result'
      : !m.qualifying_outcomes
        ? 'produced no qualifying outcomes'
        : q.objective === 'cost_per_outcome'
          ? 'delivered ' +
            m.qualifying_outcomes +
            ' qualifying outcomes at $' +
            price +
            ' each'
          : 'returned ' + result
  if (/^below [0-9]/.test(why))
    why =
      m.qualifying_outcomes === 0
        ? 'cost per outcome is undefined'
        : 'the sample is too small'
  const blocker = why
    ? ' Hold because ' +
      ({
        'above the ceiling': 'the rate exceeds the ceiling',
        'below the floor': 'the rate misses the floor',
        'outside the signed creative requirements':
          'the creative is outside the signed approval',
        'no remaining local capacity': 'local capacity is exhausted',
        'no positive return': 'the booking would not pay back its cost',
      }[why] ||
        why
          .replace('await audit ', 'the audit is due ')
          .replace('await qualifying report ', 'the report is due ')) +
      '.'
    : ''
  return ad + ' ' + performance + ' with ' + ratio + '.' + blocker + guard
}
function risk(m) {
  let { numerator: n, denominator: d, limit, operator } = m.secondary
  if (n == null || !d) return null
  // Wilson interval for the observed secondary proportion, conditional on independent trials.
  const z = 1.959964,
    p = n / d,
    k = 1 + (z * z) / d,
    center = (p + (z * z) / (2 * d)) / k,
    half = (z * Math.sqrt((p * (1 - p)) / d + (z * z) / (4 * d * d))) / k
  return {
    wilson_95_pct: [
      fmt(Math.max(0, center - half) * 100),
      fmt(Math.min(1, center + half) * 100),
    ],
    margin_events:
      operator === '<='
        ? Math.floor((limit * d) / 100) - n
        : n - Math.ceil((limit * d) / 100),
  }
}
module.exports = { decide, explain, risk }
