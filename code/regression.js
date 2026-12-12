const assert = require('node:assert/strict')
const { requests, get } = require('./data')
const { plan, prepare } = require('./agent')
const { accepts } = require('./independent')
const { analyze, frames, hybrid } = require('./hybrid')
const { snapshot } = require('./evidence')
const request = (id) => requests.find((q) => q.case_id === 'case_' + id)
const source = (id, ad) =>
  structuredClone(get(request(id)).find((x) => x.a.ad_id === ad))
const change = (id, ad, mutate) =>
  plan(request(id), {
    retrieve: (q) => {
      const rows = structuredClone(get(q))
      for (const x of rows) if (x.a.ad_id === ad) mutate(x)
      return rows
    },
  })
function blocked(id, ad, mutate) {
  const x = source(id, ad)
  mutate(x)
  prepare(request(id), x)
  assert(!x.art.fits)
  assert(!accepts(request(id), { ...x.a, ...x.d }, x.limit))
  assert(
    !change(id, ad, mutate).output.allocations_json.some(
      (a) => a.ad_variant_id === ad,
    ),
  )
}
async function run() {
  for (const s of [
    'calendar checklist',
    'Open on the calendar\nScheduling checklist',
    'Open on the calendar — CHECK-LIST',
    'Open on the calendar check list',
    'Preview before opening the calendar',
    '',
  ])
    blocked(599, 'ad_58', (x) => (x.a.ad_copy = s))
  for (const s of [
    'Scheduled post preview',
    'Scheduled post preview without a checklist',
    'checklist only',
    '',
  ])
    blocked(326, 'ad_61', (x) => (x.a.ad_copy = s))
  blocked(570, 'ad_12', (x) => (x.a.media_path = 'media/missing.jpg'))
  blocked(570, 'ad_12', (x) => (x.a.cta = 'Learn More'))
  blocked(570, 'ad_12', (x) => (x.a.ad_copy = 'Try the app.'))
  for (const [id, ad] of [
    [599, 'ad_58'],
    [326, 'ad_61'],
    [570, 'ad_12'],
  ]) {
    const x = source(id, ad)
    x.a.ad_id = 'new_variant'
    assert(prepare(request(id), x).art.fits)
  }
  const v = source(293, 'ad_13')
  v.a.ad_id = 'unseen_id'
  assert(prepare(request(293), v).art.fits)
  v.a.media_path = 'media/unknown.jpg'
  assert.equal(prepare(request(293), v).art.status, 'unknown')
  const rec = { report_id: 'z', reported_on: '2026-01-01', count: 10 }
  const copy = { ...rec, report_id: 'a' }
  for (const pair of [
    [rec, copy],
    [copy, rec],
  ])
    assert.equal(snapshot(pair, 'outcome', []).report_id, 'a')
  const conflict = (x) =>
    x.o.push(
      ...x.o.map((o) => ({ ...o, report_id: 'alternate', count: 99999 })),
    )
  const ambiguous = change(599, 'ad_58', conflict)
  assert.equal(ambiguous.output.allocations_json.length, 0)
  assert(ambiguous.trace.rows.some((x) => x.issues.length))
  assert.equal(
    ambiguous.trace.actions.filter((a) => a.action === 'recheck').length,
    1,
  )
  const recovered = plan(request(599), {
    retrieve: (q, ids) => {
      const raw = structuredClone(get(q))
      if (!ids) conflict(raw.find((x) => x.a.ad_id === 'ad_58'))
      return raw
    },
  })
  assert(recovered.trace.actions.some((a) => a.changed === 1))
  assert.equal(recovered.output.allocations_json[0].ad_variant_id, 'ad_58')
  const veto = plan(request(599), { checkPlacement: () => false })
  assert.equal(veto.output.allocations_json.length, 0)
  assert.equal(
    veto.trace.actions.filter((a) => a.action === 'validate').length,
    2,
  )
  const bundle = plan(request(293), {
    checkPlacement: (q, x) => x.region !== 'Seattle',
  })
  assert.deepEqual(
    bundle.output.allocations_json.map((a) => a.allocation_usd),
    [60],
  )
  console.log('Creative, conflict, retry and veto regressions passed')
  const q = request(599),
    x = prepare(q, source(599, 'ad_58'))
  const fixture = {
    required: ['calendar first'],
    prohibited: ['checklist'],
    verdict: 'pass',
    quote: 'Open on the calendar',
    imageIndex: null,
    observation: 'calendar instruction',
    confidence: 0.9,
  }
  const opts = {
    model: 'simulated',
    cache: new Map(),
    usage: [],
    send: async () => ({ response: JSON.stringify(fixture) }),
  }
  await analyze(q, x, opts)
  await analyze(q, x, opts)
  assert.equal(opts.usage.length, 1)
  assert.equal((await hybrid(q, opts)).output.allocations_json.length, 1)
  const bad = {
    ...opts,
    cache: new Map(),
    send: async () => ({
      response: JSON.stringify({ ...fixture, quote: 'fabricated' }),
    }),
  }
  await assert.rejects(analyze(q, x, bad))
  assert.equal((await hybrid(q, bad)).output.allocations_json.length, 0)
  console.log(
    'Simulated inference, cache and ungrounded response rejection passed',
  )
  if (process.env.FFMPEG) {
    const t = requests
      .map((q) => ({
        q,
        x: get(q).find((x) => x.v.length && x.a.media_path.endsWith('.mp4')),
      }))
      .find((t) => t.x)
    const samples = frames(t.x)
    assert(samples.length > 0)
    for (const image of samples)
      assert.equal(Buffer.from(image.base64, 'base64').readUInt16BE(), 0xffd8)
    console.log(
      samples.length,
      'real JPEG frames extracted from served segments',
      t.q.case_id,
    )
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
