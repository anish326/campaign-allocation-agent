// All posted caps and reservation prices in this release are whole USD.
const add = (a, f) => a.reduce((s, x) => s + f(x), 0)
function contract(q) {
  const t = q.question
  const shared = [
    ...t.matchAll(
      /(?:shared|combined|collective) (?:cap|ceiling|limit)[^.$]{0,90}?(?:effective|in force|applies)(?: on| from)? ([\d-]+)[^.$]{0,32}\$(\d+)/gi,
    ),
  ]
    .map(([, date, value]) => ({ date, value: +value }))
    .filter((x) => x.date <= q.as_of)
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1)
  if (/(?:shared|combined) (?:cap|ceiling|limit)/i.test(t) && !shared)
    throw Error('Unresolved shared cap for ' + q.case_id)
  const rules = {
    budget: +q.budget_usd,
    shared,
    ceiling: Math.min(+q.budget_usd, shared?.value ?? Infinity),
    objective: q.objective,
    minimum: +(
      t.match(/(?:at least|no fewer than) (\d+) confirmed outcomes/i)?.[1] || 1
    ),
    exclusive: /one more .* block|at most one|one complete block/i.test(t),
    guard: {
      name: q.secondary_metric,
      op: q.secondary_operator,
      threshold: +q.secondary_limit_pct,
    },
    local: t.match(/(\d+)% uninstall cap in every funded market/)?.[1],
    cutoff: q.as_of,
  }
  if (!Number.isInteger(rules.ceiling) || rules.ceiling < 0)
    throw Error('Invalid whole-dollar ceiling')
  if (/bundle overlaps|fixed booking (?:options|alternatives)/i.test(t)) {
    const singles = [
      ...t.matchAll(
        /spend \$(\d+) on (ad_\d+) in ([\w ]+) for (\d+) qualifying orders from (\d+) installs with (\d+) expected uninstalls?/g,
      ),
    ].map(([, price, ad, market, count, base, bad]) => ({
      price: +price,
      ad,
      market,
      count: +count,
      base: +base,
      bad: +bad,
    }))
    const parts = t.split('bundle:')[1].split('Buy each')[0]
    const bundle = [
      ...parts.matchAll(/\$(\d+) (?:on )?(\w+) (ad_\d+) for (\d+)/g),
    ].map(([, price, market, ad, count]) => {
      const [, bad, base] = parts.match(
        new RegExp(
          '(\\d+)(?: uninstalls?)? from (\\d+) ' + market + ' installs',
        ),
      )
      return {
        price: +price,
        market,
        ad,
        count: +count,
        bad: +bad,
        base: +base,
      }
    })
    if (singles.length !== 2 || bundle.length !== 2)
      throw Error('Incomplete quote')
    rules.options = [...singles.map((line) => [line]), bundle]
  }
  return rules
}
function portfolio(rules, candidates) {
  const options = rules.options,
    alternatives = []
  for (let mask = 0; mask < 2 ** options.length; mask++) {
    let lines = options.flatMap((group, i) => (mask & (1 << i) ? group : []))
    const used = new Set(),
      scopeSpend = {},
      picks = []
    let price = add(lines, (l) => l.price),
      count = add(lines, (l) => l.count),
      bad = add(lines, (l) => l.bad),
      base = add(lines, (l) => l.base)
    let reason =
      price > rules.ceiling
        ? 'budget'
        : 100 * bad > base * rules.guard.threshold
          ? 'account rate'
          : ''
    for (const l of lines) {
      let c = candidates.find(
        (c) => c.x.s.region === l.market && c.x.a.ad_id === l.ad,
      )
      if (!c || l.price > c.cap) {
        reason = 'unavailable'
        break
      }
      if (used.has(l.market)) {
        reason = 'overlap'
        break
      }
      used.add(l.market)
      const s = c.x.s
      scopeSpend[s.scope_id] = (scopeSpend[s.scope_id] || 0) + l.price
      if (scopeSpend[s.scope_id] > s.max_spend_usd && s.max_spend_usd != null)
        reason = 'scope ceiling'
      if (rules.local && 100 * l.bad > +rules.local * l.base)
        reason = 'local rate'
      picks.push({ c, amount: l.price, line: l })
    }
    alternatives.push({ mask, price, count, bad, base, reason, picks })
  }
  let best = alternatives
    .filter((a) => !a.reason)
    .sort((a, b) => b.count - a.count || a.price - b.price)[0]
  return {
    picks: best.picks,
    value: best.count,
    alternatives: alternatives.map(({ picks, ...v }) => v),
    selected: best.mask,
  }
}
// Multiple-choice knapsack. State = total dollars, current scope dollars, booking count where exclusive.
// Dominance pruning retains the best objective for every reachable state.
function optimize(rules, candidates) {
  const allowed = candidates
    .filter((c) => !c.reason && c.rank > 0)
    .sort((a, b) => b.rank - a.rank)
  if (rules.options) return portfolio(rules, allowed)
  const exclusive = rules.exclusive || allowed.some((c) => c.fixed)
  let frontier = [{ spent: 0, value: 0, picks: [] }],
    states = 1
  for (const group of Object.values(
    Object.groupBy(allowed, (c) => c.x.s.scope_id),
  )) {
    frontier = frontier.map((p) => ({ ...p, local: 0 }))
    for (const c of group) {
      const next = new Map()
      for (const p of frontier) {
        const max =
          exclusive && p.picks.length
            ? 0
            : Math.min(
                c.cap,
                rules.ceiling - p.spent,
                (c.x.s.max_spend_usd ?? rules.ceiling) - p.local,
              )
        const step = c.fixed ? c.metric.booking_usd : 1
        if (step <= 0) throw Error('Invalid price')
        for (let amount = 0; amount <= max; amount += step) {
          const spent = p.spent + amount,
            local = p.local + amount
          const value =
            p.value + (amount ? (c.fixed ? c.rank : c.rank * amount) : 0)
          const key = spent * (rules.ceiling + 1) + local
          if (!next.has(key) || value > next.get(key).value + 1e-10)
            next.set(key, {
              spent,
              local,
              value,
              picks: amount ? [...p.picks, { c, amount }] : p.picks,
            })
        }
      }
      frontier = [...next.values()]
      states += frontier.length
    }
    const collapsed = new Map()
    for (const p of frontier)
      if (!collapsed.has(p.spent) || p.value > collapsed.get(p.spent).value)
        collapsed.set(p.spent, p)
    frontier = [...collapsed.values()]
  }
  let best = frontier.reduce((a, b) => (b.value > a.value + 1e-10 ? b : a))
  return { picks: best.picks, value: best.value, states }
}
module.exports = { contract, optimize }
