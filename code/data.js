const fs = require('node:fs'),
  { DatabaseSync } = require('node:sqlite')
function csv(path) {
  let [h, ...rows] = fs.readFileSync(path, 'utf8').trim().split(/\r?\n/),
    keys = h.split(',')
  return rows.map((s) => {
    let i = 0
    return Object.fromEntries(
      [...s.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map(([, v]) => [
        keys[i++],
        v.startsWith('"') ? v.slice(1, -1).replaceAll('""', '"') : v,
      ]),
    )
  })
}
function group(a, key) {
  return Object.groupBy(a, (x) => x[key])
}
let db = {}
for (let f of fs.readdirSync('dataset').filter((x) => x.endsWith('.sqlite'))) {
  let d = new DatabaseSync('dataset/' + f, { readOnly: true }),
    k = f.split('.')[0]
  db[k] = d.prepare('select * from ' + k).all()
  d.close()
}
let briefs = {}
for (let f of fs.readdirSync('dataset/campaign_briefs')) {
  let b = fs.readFileSync('dataset/campaign_briefs/' + f, 'utf8')
  briefs[b.match(/campaign_\d+/)[0]] = b
}
let requests = csv('dataset/marketing_requests.csv'),
  samples = csv('dataset/sample_marketing_requests.csv')
function get(q) {
  let by = (t, k, id) => db[t].filter((x) => x[k] === id),
    scopes = by('case_scopes', 'case_id', q.case_id)
  return scopes
    .flatMap((s) =>
      by('delivery_report', 'scope_id', s.scope_id).map((d) => {
        let rows = (t) =>
          by(t, 'delivery_id', d.delivery_id).filter(
            (r) => r.reported_on <= q.as_of,
          )
        return {
          s,
          d,
          a: by('ads', 'ad_id', d.ad_id)[0],
          o: rows('outcome_reports'),
          r: rows('secondary_reports'),
          v: rows('video_segment_metrics'),
          b: rows('ab_tests'),
          l: by('ad_limits', 'scope_id', s.scope_id).filter(
            (x) =>
              x.ad_id === d.ad_id &&
              x.reported_on <= q.as_of &&
              x.effective_on <= q.as_of,
          ),
        }
      }),
    )
    .filter((x) => x.d.delivery_date <= q.as_of)
    .map(order)
}
module.exports = { csv, group, db, requests, samples, get, briefs }

function order(x) {
  for (const [key, id] of Object.entries({
    o: 'report_id',
    r: 'report_id',
    l: 'limit_id',
    v: 'segment_report_id',
  }))
    x[key].sort((a, b) => a[id].localeCompare(b[id]))
  return x
}
module.exports.order = order
