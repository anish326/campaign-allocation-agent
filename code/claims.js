// Validate output against release records, including evidence that is not used in ranking.
const assert = require('node:assert/strict')
const { db } = require('./data')
function auditPrice(q, signed, p, left) {
  const amounts = (s) => [...s.matchAll(/\$(\d+(?:\.\d+)?)/g)].map((m) => +m[1])
  const question = q.question
  let expected,
    charge = 0
  if (/approved unique users per arm/.test(signed)) {
    const offers = signed.split('. ').filter((v) => v.includes(' costs $'))
    const [start] = signed.match(/February \d+/g),
      [end] = question.match(/February \d+/g)
    const year = q.as_of.slice(0, 4),
      parse = (md) => Date.parse(md + ', ' + year + ' UTC')
    const lag = Number(signed.match(/allow (\w+)/i)[1].replace('two', '2'))
    const checks = offers.map((v) => {
      const [total, minimum, a, b] = v.match(/\d+/g).map(Number)
      const [inventory, pace] =
        v.indexOf('has') < v.indexOf('deliver') ? [a, b] : [b, a]
      const finish = parse(start) + (Math.ceil(minimum / pace) + lag) * 86400000
      const name = v.split(' ')[0],
        offer = [p, ...p.alternatives].find((x) => x.slot === name)
      assert(offer, 'missing quoted alternative')
      assert.equal(
        offer.result_date,
        new Date(finish).toISOString().slice(0, 10),
      )
      assert.equal(offer.sample_size_per_arm, minimum)
      assert.equal(offer.available_per_arm, inventory)
      assert.equal(offer.estimated_cost_usd, total)
      const feasible =
        total <= left && minimum <= inventory && finish <= parse(end)
      assert.equal(offer.feasible, feasible)
      return { total, minimum, feasible, name }
    })
    const best = checks
      .filter((x) => x.feasible)
      .sort((a, b) => b.minimum - a.minimum)[0]
    if (best) assert.equal(p.slot, best.name)
    expected = checks.find((x) => x.name === p.slot).total
  } else if (/media floor|Media is/.test(signed)) {
    const [arm, setup = 0] = amounts(signed)
    charge = setup
    expected = arm * 2 + setup
  } else if (
    /(?:media per arm|media for each arm|per-arm minimum)/i.test(question)
  ) {
    const [arm, setup = 0] = amounts(
      question.slice(
        question.search(
          /(?:requires|needs) at least \$|at \$\d+ of media|\$\d+-per-arm/,
        ),
      ),
    )
    charge = setup
    expected = arm * 2 + setup
  }
  if (expected !== undefined) {
    assert.equal(p?.estimated_cost_usd, expected, 'test cost versus source')
    assert.equal(p.setup_fee_usd, charge)
    assert.equal(p.fits_budget, expected <= left)
    assert.equal(
      p.feasible,
      expected <= left &&
        p.fits_deadline !== false &&
        p.fits_inventory !== false,
    )
  }
}
function claims(q, expected, t, o) {
  const source = new Map(
    o.evidence_refs_json.map((x) => [x.source_id, x.detail]),
  )
  const text = q.question
  assert(
    o.rationale.includes(q.secondary_metric.replaceAll('_', ' ')) &&
      o.rationale.includes(q.secondary_limit_pct + '%'),
    'rationale missing guardrail',
  )
  if (!o.allocations_json.length) assert(o.rationale.includes('Hold all spend'))
  for (const a of o.allocations_json) {
    const s = expected.find((x) => x.s.scope_id === a.scope.scope_id).s
    assert(
      o.rationale.includes(
        '$' + a.allocation_usd + ' ' + a.ad_variant_id + ' in ' + s.region,
      ),
      'unsupported rollout narrative',
    )
  }
  const ref = text.match(/delivery_\d+/)?.[0]
  if (ref) {
    const d = db.delivery_report.find(
      (x) => x.delivery_id === ref && x.delivery_date <= q.as_of,
    )
    const a = db.ads.find((x) => x.ad_id === d.ad_id),
      s = db.case_scopes.find((x) => x.scope_id === d.scope_id)
    assert.equal(
      source.get(ref),
      [
        a.brand,
        s.region,
        s.channel,
        d.impressions,
        'impressions on',
        d.delivery_date,
      ].join(' '),
      'benchmark provenance',
    )
    for (const r of db.outcome_reports.filter(
      (x) => x.delivery_id === ref && x.reported_on <= q.as_of,
    ))
      assert(
        source
          .get(r.report_id)
          ?.includes(ref + ' ' + r.event + ' ' + r.count + '.'),
      )
  }
  for (const c of o.creative_recommendations_json) {
    const a = db.ads.find((x) => x.ad_id === c.source_id)
    if (a?.ad_source === 'peer') {
      assert.equal(c.reference, a.ad_copy)
      continue
    }
    const witnesses = t.rows.filter(
      (x) => x.a.ad_id === c.source_id && x.art.reference === c.reference,
    )
    assert(witnesses.length, 'creative reference differs from inspected asset')
    if (a?.ad_copy)
      assert(c.reference.includes(a.ad_copy.split('\n')[0]), 'copy not found')
    for (let [, s] of c.reference.matchAll(/(\d+\.\d+)s\b/g)) {
      const v = expected
        .filter((x) => x.a.ad_id === c.source_id)
        .flatMap((x) => x.v)
      if (v.length)
        assert(
          v.some(
            (r) =>
              r.segment_start_ms <= +s * 1000 && r.segment_end_ms >= +s * 1000,
          ),
          'timestamp not served',
        )
    }
  }
  const tested = expected.filter((x) => x.b.length)
  if (new Set(tested.map((x) => x.a.cta)).size > 1) {
    const a = o.comparisons_json.find((x) => x.status === 'analyzed')
    assert(
      a?.varied.some(
        (v) =>
          v.includes('CTA') &&
          tested.every((x) => v.includes(x.a.cta || 'none')),
      ),
      'CTA difference omitted',
    )
  }
  let p = o.comparisons_json.find((x) => x.status === 'proposed')
  const zero = text.match(/test for (ad_\d+) only/)?.[1]
  if (zero)
    assert.equal(
      !!p,
      o.decision_metrics_json.some(
        (m) => m.ad_variant_id === zero && m.qualifying_outcomes === 0,
      ),
    )
  if (
    /awaiting approval|one follow-up A\/B|separate test slot|shipped creative to use|idea from the peer|clip itself|wording change/i.test(
      text,
    )
  )
    assert(p, 'required proposal absent')
  const mostRecent = expected
    .filter((x) => x.s.eligible)
    .map(
      (x) =>
        x.l
          .slice()
          .sort(
            (a, b) =>
              b.reported_on.localeCompare(a.reported_on) ||
              b.effective_on.localeCompare(a.effective_on),
          )[0]?.reason,
    )
  const terms =
    mostRecent.find((v) =>
      /media floor|Media is|approved unique users per arm/.test(v),
    ) || ''
  if (terms) assert(p, 'missing priced test')
  auditPrice(q, terms, p, o.unallocated_budget_usd)
  if (p) {
    const control = expected.find(
      (x) =>
        x.s.scope_id === p.scope.scope_id &&
        x.a.ad_id === p.arms[0].split(' ')[0],
    )
    assert(
      control?.s.eligible &&
        p.arms[0] !== p.arms[1] &&
        p.varied[0] === p.treatment,
    )
    assert(
      p.held_fixed.includes(control.s.channel) &&
        p.held_fixed.includes('CTA ' + (control.a.cta || 'none')),
    )
    assert(
      o.creative_recommendations_json.some(
        (c) =>
          c.reference === p.control_reference &&
          c.proposed_change === p.treatment,
      ),
    )
    if (p.treatment.startsWith('Prepend only')) {
      const line = p.treatment.match(/“(.+)”/)[1]
      assert(!control.a.ad_copy?.includes(line))
      if (
        /Telugu body/.test(terms + control.l.map((x) => x.reason).join()) &&
        /[\u0c00-\u0c7f]/.test(control.a.ad_copy)
      )
        assert(/[\u0c00-\u0c7f]/.test(line))
    }
  }
}
module.exports = claims
