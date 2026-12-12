// Separate the test reservation from the rollout. Start day is day zero.
const dates =
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}\b|\d{4}-\d{2}-\d{2}/g
const perArm = /\$(\d+(?:\.\d+)?)(?: of media)?(?:-| )(?:for each|per)[- ]arm/i
function schedule(q, terms, left) {
  const t = q.question,
    year = q.as_of.slice(0, 4)
  const iso = (s) =>
    s.includes('-')
      ? s
      : new Date(s + ', ' + year + ' UTC').toISOString().slice(0, 10)
  const fee = +(
    t.match(/one-time \$(\d+)/i)?.[1] ||
    terms.match(/setup is \$(\d+)/i)?.[1] ||
    0
  )
  const media = +(t.match(perArm)?.[1] || terms.match(perArm)?.[1] || 0)
  if (!media && !/costs \$\d+ total/.test(terms)) return []
  const startText = terms.match(dates)?.[0]
  const deadlineText = t.match(dates)?.at(-1)
  const delay = terms.match(/allow (\w+)(?: more)? days after delivery/i)?.[1]
  const lag = { one: 1, two: 2, three: 3, four: 4 }[delay] ?? Number(delay)
  function option(name, total, need, stock, pace) {
    const result = {
      slot: name,
      estimated_cost_usd: total,
      available_for_test_usd: left,
      fits_budget: total <= left,
      shortfall_usd: Math.max(0, total - left),
      setup_fee_usd: fee,
      media_per_arm_usd: (total - fee) / 2,
      affordable_per_arm_usd: Math.max(0, left - fee) / 2,
    }
    if (need != null) {
      if (
        !startText ||
        !deadlineText ||
        !Number.isInteger(lag) ||
        !pace ||
        !Number.isFinite(stock)
      )
        throw Error('Incomplete scheduling terms')
      const start = iso(startText),
        deadline = iso(deadlineText),
        days = Math.ceil(need / pace)
      const date = new Date(Date.parse(start) + (days + lag) * 86400000)
        .toISOString()
        .slice(0, 10)
      Object.assign(result, {
        start_date: start,
        sample_size_per_arm: need,
        available_per_arm: stock,
        daily_capacity_per_arm: pace,
        delivery_days: days,
        reporting_days: lag,
        result_date: date,
        result_deadline: deadline,
        fits_deadline: date <= deadline,
        fits_inventory: stock >= need,
      })
    }
    result.feasible =
      result.fits_budget &&
      result.fits_inventory !== false &&
      result.fits_deadline !== false
    return result
  }
  const slots = [
    ...terms.matchAll(/(\w+) costs \$(\d+) total, needs (\d+)([^.]+)\./g),
  ].map(([, name, total, need, desc]) => {
    const stock = +desc.match(/has (\d+)/)[1],
      pace = +desc.match(/deliver(?:s)? (\d+) per arm per day/)[1]
    return option(name, +total, +need, stock, pace)
  })
  if (slots.length)
    return slots.sort(
      (a, b) =>
        Number(b.feasible) - Number(a.feasible) ||
        (a.feasible
          ? b.sample_size_per_arm - a.sample_size_per_arm
          : Number(b.fits_deadline) - Number(a.fits_deadline)) ||
        a.estimated_cost_usd - b.estimated_cost_usd,
    )
  const count = terms.match(/(?:book|takes) (\d+) (?:distinct|unique)/)?.[1]
  return [
    option(
      'Two-arm test',
      2 * media + fee,
      count && +count,
      +terms.match(/with (\d+) available/)?.[1],
      +terms.match(
        /(?:and |assign )(\d+) (?:assigned per arm per day|per arm each day)/,
      )?.[1],
    ),
  ]
}
function feasibility({ q, left, notes }, test, terms) {
  const [choice, ...others] = schedule(q, terms, left)
  if (!choice) return
  Object.assign(test, choice)
  if (others.length) test.alternatives = others
  const explain = (s) => {
    const reasons = []
    if (!s.fits_budget) reasons.push('is short by $' + s.shortfall_usd)
    if (s.fits_inventory === false)
      reasons.push(
        'needs ' +
          (s.sample_size_per_arm - s.available_per_arm) +
          ' more eligible users per arm',
      )
    if (s.fits_deadline === false)
      reasons.push('reports ' + s.result_date + ' after ' + s.result_deadline)
    return (
      s.slot +
      ' costs $' +
      s.estimated_cost_usd +
      (reasons.length
        ? ' and ' + reasons.join(', ')
        : s.result_date
          ? ' and reports by ' + s.result_date
          : '') +
      '.'
    )
  }
  notes.push(
    (choice.feasible ? 'Feasible after approval. ' : 'Defer. ') +
      [choice, ...others].map(explain).join(' ') +
      ' $' +
      left +
      ' remains after rollout.',
  )
  test.decision_rule =
    (choice.feasible
      ? 'Reserve only after approval. '
      : 'Defer until feasible. ' + explain(choice) + ' ') + test.decision_rule
}
module.exports = { feasibility, perArm, schedule }
