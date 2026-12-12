const get = require('./retrieve')
// Only revisit deliveries with missing or contradictory evidence. Never retry unchanged results.
function collect(q, prepare, options = {}) {
  const retrieve = options.retrieve || get
  const rows = retrieve(q).map((x) => prepare(q, x))
  const actions = [{ action: 'retrieve', deliveries: rows.length }]
  const pending = (x) =>
    x.s.eligible &&
    (x.issues.length ||
      x.art.status === 'unknown' ||
      x.outcome?.count == null ||
      x.review?.numerator == null)
  for (let round = 1; round <= 3; round++) {
    const targets = rows.filter(pending)
    if (!targets.length) break
    const ids = targets.map((x) => x.d.delivery_id)
    const fresh = retrieve(q, ids).filter((x) => ids.includes(x.d.delivery_id))
    let changed = 0
    for (const x of fresh) {
      const i = rows.findIndex((r) => r.d.delivery_id === x.d.delivery_id)
      const next = prepare(q, x)
      if (JSON.stringify(next) !== JSON.stringify(rows[i])) {
        rows[i] = next
        changed++
      }
    }
    actions.push({ action: 'recheck', round, ids, changed })
    if (!changed) break
  }
  actions.push({
    action: 'score',
    unresolved: rows.filter(pending).map((x) => x.d.delivery_id),
  })
  return { rows, actions }
}
module.exports = { collect }

// Validate every tentative pick against a separate implementation before committing spend.
function validate(q, candidates, decide, actions, options) {
  const check = options.checkPlacement || require('./independent').accepts
  const approved = (c) =>
    c.rows.every((x) => {
      if (
        options.reviews &&
        options.reviews[x.d.delivery_id]?.verdict !== 'pass'
      )
        return false
      try {
        return check(q, { ...x.s, ...x.a, ...x.d }, x.limit)
      } catch {
        return false
      }
    })
  for (let pass = 0; pass <= 3; pass++) {
    const decision = decide(q, candidates)
    const failed = decision.funded.filter((c) => !approved(c))
    actions.push({
      action: 'validate',
      pass,
      failed: failed.map((c) => c.x.d.delivery_id),
    })
    if (!failed.length) return decision
    for (const c of failed) c.reason = 'independent creative review failed'
    if (pass === 3) {
      for (const c of candidates)
        if (!c.reason) c.reason = 'review limit reached'
      actions.push({ action: 'withhold', reason: 'replanning limit reached' })
      return decide(q, candidates)
    }
  }
}
module.exports.validate = validate
