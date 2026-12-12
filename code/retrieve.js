// Bypass the in-memory report cache only for unresolved deliveries.
const { DatabaseSync } = require('node:sqlite')
const { get, order } = require('./data')
const sources = new Map()
function select(table, where, params) {
  if (!sources.has(table))
    sources.set(
      table,
      new DatabaseSync('dataset/' + table + '.sqlite', { readOnly: true }),
    )
  return sources
    .get(table)
    .prepare('SELECT * FROM ' + table + ' WHERE ' + where)
    .all(...params)
}
function refresh(q, ids) {
  if (!ids) return get(q)
  return get(q)
    .filter((x) => ids.includes(x.d.delivery_id))
    .map((x) => {
      const reports = (name) =>
        select(name, 'delivery_id=? AND reported_on<=?', [
          x.d.delivery_id,
          q.as_of,
        ])
      const [ad] = select('ads', 'ad_id=?', [x.a.ad_id])
      return {
        ...x,
        a: ad,
        o: reports('outcome_reports'),
        r: reports('secondary_reports'),
        v: reports('video_segment_metrics'),
        l: select(
          'ad_limits',
          'scope_id=? AND ad_id=? AND effective_on<=? AND reported_on<=?',
          [x.s.scope_id, x.a.ad_id, q.as_of, q.as_of],
        ),
      }
    })
    .map(order)
}
module.exports = refresh
