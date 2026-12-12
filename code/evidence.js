// Apply precedence before comparing facts. IDs only break ties between equivalent facts.
const keys = {
  outcome: ['count', 'stage', 'settles_on', 'measurement_definition'],
  audit: ['numerator', 'denominator', 'window_days', 'settles_on'],
  limit: ['max_spend_usd', 'remaining_capacity', 'reason'],
}
const id = (r) => r.report_id ?? r.limit_id ?? ''
function snapshot(records, type, issues) {
  const ordered = records
    .slice()
    .sort(
      (a, b) =>
        b.reported_on.localeCompare(a.reported_on) ||
        (b.effective_on || '').localeCompare(a.effective_on || '') ||
        id(a).localeCompare(id(b)),
    )
  const first = ordered[0]
  if (!first) return
  const peers = ordered.filter(
    (r) =>
      r.reported_on === first.reported_on &&
      r.effective_on === first.effective_on,
  )
  if (peers.some((r) => keys[type].some((k) => r[k] !== first[k]))) {
    issues.push({
      type,
      reason: 'conflicting snapshots',
      records: peers.map(id),
    })
    return
  }
  return first
}
function resolve(q, x) {
  const issues = (x.issues = [])
  x.limit = snapshot(
    x.l.filter((r) => r.reported_on <= q.as_of && r.effective_on <= q.as_of),
    'limit',
    issues,
  )
  x.outcome = snapshot(
    x.o.filter(
      (r) =>
        r.reported_on <= q.as_of &&
        r.event === q.success_event &&
        !/^Operational dashboard/.test(r.measurement_definition),
    ),
    'outcome',
    issues,
  )
  const audit = (metric) =>
    snapshot(
      x.r.filter((r) => r.metric === metric && r.reported_on <= q.as_of),
      'audit',
      issues,
    )
  x.review = audit(q.secondary_metric)
  if (q.secondary_metric === 'first_attempt_assigned_test_link_share')
    x.live = audit('live_mode_misrouting_rate')
}
module.exports = { resolve, snapshot }
