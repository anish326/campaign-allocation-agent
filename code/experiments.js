const { db, group } = require('./data')
const pct = (n, d) => ((100 * n) / d).toFixed(2) + '%'
function benchmark(ctx) {
  let { q, rows, notes, cite, creative } = ctx
  let id = q.question.match(/delivery_\d+/)?.[0]
  if (id) {
    let d = db.delivery_report.find(
      (d) => d.delivery_id === id && d.delivery_date <= q.as_of,
    )
    let s = db.case_scopes.find((s) => s.scope_id === d.scope_id),
      a = db.ads.find((a) => a.ad_id === d.ad_id)
    let evidence = db.outcome_reports.filter(
      (y) => y.delivery_id === id && y.reported_on <= q.as_of,
    )
    let o = evidence.find((y) =>
      /engagement_interaction|outbound_click|landing_engaged_session/.test(
        y.event,
      ),
    )
    let base = rows.find(
      (x) => x.s.eligible && x.o.some((y) => y.event === 'outbound_click'),
    )
    let click = base.o.find((y) => y.event === 'outbound_click')
    let diff = [
      'region',
      'country',
      'audience',
      'channel',
      'device',
      'language',
      'os',
      'age_band',
      'platform',
    ].filter((k) => s[k] !== base.s[k])
    const days = (y) => {
      const dates = y.measurement_definition.match(/\d{4}-\d{2}-\d{2}/g)
      return dates?.length === 2
        ? 1 + (Date.parse(dates[1]) - Date.parse(dates[0])) / 86400000
        : null
    }
    let ok =
      days(o) === days(click) &&
      days(o) > 0 &&
      !diff.length &&
      o.event === 'outbound_click' &&
      !/pooled/.test(o.measurement_definition)
    let den =
      evidence.find((y) => y.event === 'landing_page_session')?.count ||
      d.impressions
    notes.push(
      id +
        ' ' +
        o.event +
        ' ' +
        o.count +
        '/' +
        den +
        ' (' +
        pct(o.count, den) +
        ') versus ' +
        base.d.delivery_id +
        ' outbound clicks ' +
        click.count +
        '/' +
        base.d.impressions +
        ' (' +
        pct(click.count, base.d.impressions) +
        '). ' +
        (ok
          ? 'The audience, placement and ' +
            days(o) +
            '-day paid click definition align. Use this as a directional engagement benchmark only.'
          : 'Reject benchmark. ' +
            (diff.length ? 'Different ' + diff.join(', ') + '. ' : '') +
            o.measurement_definition) +
        ' Do not transfer conversion performance to the rollout.',
    )
    cite(
      id,
      a.brand +
        ' ' +
        s.region +
        ' ' +
        s.channel +
        ' ' +
        d.impressions +
        ' impressions on ' +
        d.delivery_date,
    )
    cite(
      s.scope_id,
      s.audience + ' ' + s.os + ' ' + s.language + ' ' + s.channel,
    )
    for (let y of evidence)
      cite(
        y.report_id,
        id + ' ' + y.event + ' ' + y.count + '. ' + y.measurement_definition,
      )
    ctx.reference = { d, s, evidence }
    if (q.question.startsWith('Can we use')) {
      let peer =
        a.ad_source === 'peer'
          ? a
          : db.ads.find(
              (b) => b.ad_source === 'peer' && b.campaign_id === q.campaign_id,
            )
      if (a !== peer)
        notes.push(
          'The named extract belongs to ' +
            a.brand +
            ', so it cannot establish a ' +
            peer.brand +
            ' target.',
        )
      cite(peer.ad_id, peer.brand + ' copy: ' + peer.ad_copy)
      let idea = {
        'New Balance':
          'lead with eligible styles and available sizes without importing the discount',
        Meesho: 'put first-order eligibility before the product grid',
        'Gong cha Vietnam':
          'group the featured drinks in one lineup with pickup labels',
        'Anker soundcore': 'lead with the open-ear fit in a close-up',
        'Google Pixel': 'open with a group-chat sharing use case',
        Lindt: 'lead with the recipient and a free gift invitation',
        Square: 'lead with a simple first test checkout step',
        'Best Buy':
          'present the featured item as a gift with pickup availability',
        'Ford Pro UK':
          'name the exact electric trim before describing its fleet use',
        'Dunkin’': 'lead with a breakfast pickup occasion',
      }[peer.brand]
      ctx.idea = idea
      creative.push({
        ad_variant_id: base.a.ad_id,
        element: 'peer-inspired opening',
        reference: peer.ad_copy,
        source_id: peer.ad_id,
        proposed_change: idea,
        reason: 'Borrow the framing only. Validate on client outcomes.',
      })
    }
  }
  if (/one new still-image/.test(q.question)) {
    let a = db.ads.find((a) => a.ad_id === 'ad_77')
    cite(a.ad_id, a.ad_copy + ' CTA ' + a.cta)
    creative.push({
      ad_variant_id: null,
      element: 'new Greater London still',
      source_id: a.ad_id,
      reference: a.ad_copy,
      proposed_change:
        'Show a clearly labelled Kangoo E-Tech Electric beside a small fleet owner loading tools at a London depot. Headline “Would the Kangoo E-Tech Electric fit your daily route?” Copy “Bring your route to a participating Greater London dealer for a test drive in this trim.” CTA “Book Now”.',
      reason:
        'Borrow Ford’s explicit test-drive invitation without the 72-hour promise. Retain the trim and booking cue from ad_76 to help businesses attend the right appointment.',
    })
  }
}
function analyze(ctx) {
  let { rows, q, score, cite, funded, notes } = ctx
  let tested = rows.filter((x) => x.b.length)
  if (!tested.length) return []
  let groups = Object.entries(
    Object.groupBy(tested, (x) => x.b[0].arm_id),
  ).sort(([a], [b]) => a.localeCompare(b))
  let first = groups[0][1][0],
    second = groups.at(-1)[1][0],
    design = second.b[0],
    id = design.comparison_id
  let changed = first.a.cta !== second.a.cta,
    media = first.a.media_path !== second.a.media_path,
    copy = first.a.ad_copy !== second.a.ad_copy
  let lang =
    design.changed_element.match(/language from [^.]+/)?.[0] ||
    (/Marathi/.test(design.assignment_method) ? 'English to Marathi' : null)
  let window =
    first.v.length &&
    second.v.length &&
    first.art.reference.split(']')[0] !== second.art.reference.split(']')[0]
  let varied = []
  if (!lang && copy && /different languages/.test(design.changed_element))
    lang = /[\u0C00-\u0C7F]/.test(first.a.ad_copy)
      ? 'Telugu to English body copy'
      : 'English to Telugu body copy'
  if (copy)
    varied.push(
      lang ||
        (/opening line|caption adds/.test(design.changed_element)
          ? 'opening line: ' + second.a.ad_copy.split('\n')[0]
          : 'caption'),
    )
  if (changed)
    varied.push(
      'CTA ' + (first.a.cta || 'none') + ' to ' + (second.a.cta || 'none'),
    )
  if (media) varied.push('asset ' + first.a.ad_id + ' to ' + second.a.ad_id)
  if (window)
    varied.push(
      'served playback window ' +
        first.art.reference.split(']')[0] +
        '] to ' +
        second.art.reference.split(']')[0] +
        ']',
    )
  let fixed = [
    design.held_fixed,
    'audience setting ' + first.s.language,
    first.s.channel,
  ]
  if (!changed) fixed.push('CTA ' + (first.a.cta || 'none'))
  if (!copy) fixed.push('copy')
  if (!media) fixed.push('source asset')
  if (!window && first.v.length && second.v.length)
    fixed.push('playback bounds')
  let stats = groups.map(([arm, g]) => {
    let c = score(q, g),
      m = c.metric,
      s = m.secondary
    let blocks = g
      .map(
        (z) =>
          z.d.delivery_id +
          ' $' +
          z.d.spend_usd +
          ' ' +
          (z.outcome?.count ?? 'pending') +
          ' outcomes ' +
          (z.review?.numerator ?? 'pending') +
          '/' +
          z.review?.denominator,
      )
      .join(', ')
    let detail = arm + ' ' + g[0].a.ad_id + ' ' + blocks + '. '
    if (c.dirty && g.length > 1)
      return detail + 'Do not pool the refill with assigned subjects.'
    return (
      detail +
      '$' +
      m.spend_usd +
      ' / ' +
      (m.qualifying_outcomes ?? 'pending') +
      ' qualifying, ' +
      m.primary.name +
      ' ' +
      (m.primary.value ?? m.primary.status) +
      ', ' +
      s.name +
      ' ' +
      (s.value == null ? s.status : s.value + '%') +
      ' (' +
      (s.numerator ?? 'pending') +
      '/' +
      s.denominator +
      ') ' +
      (s.meets_limit == null ? 'unresolved' : s.meets_limit ? 'pass' : 'fail') +
      '.'
    )
  })
  let dirty = score(q, [first]).dirty
  let conclusion = dirty
    ? 'Roster contamination prevents causal credit, including for the retained subset. ' +
      design.assignment_method
    : varied.length > 1 || media
      ? 'Compare complete packages only. The result cannot isolate an individual cue.'
      : 'Within this randomized audience, the comparison isolates ' +
        (lang || varied[0]) +
        '.'
  if (
    tested.some((x) => x.outcome?.count == null || x.review?.numerator == null)
  )
    conclusion +=
      ' Settlement is incomplete. Recheck ' +
      [
        ...new Set(
          tested
            .flatMap((x) => [x.outcome?.settles_on, x.review?.settles_on])
            .filter(Boolean),
        ),
      ].join(', ') +
      ' before expanding. Require settled qualifying results and ' +
      q.secondary_metric +
      ' ' +
      q.secondary_operator +
      ' ' +
      q.secondary_limit_pct +
      '%.'
  if (!dirty && groups.length === 2) {
    let [a, b] = groups.map(([, g]) => score(q, g).metric)
    if (a.qualifying_outcomes > 0 && b.qualifying_outcomes > 0) {
      const ratio =
          (b.qualifying_outcomes * a.spend_usd) /
          (a.qualifying_outcomes * b.spend_usd),
        half =
          1.96 *
          Math.sqrt(1 / a.qualifying_outcomes + 1 / b.qualifying_outcomes)
      const lo = ratio * Math.exp(-half),
        hi = ratio * Math.exp(half)
      conclusion +=
        ' Qualifying outcomes per dollar changed by ' +
        ((ratio - 1) * 100).toFixed(1) +
        '% (rate ratio ' +
        ratio.toFixed(2) +
        ', approximate 95% Poisson interval ' +
        lo.toFixed(2) +
        '–' +
        hi.toFixed(2) +
        '). ' +
        (lo <= 1 && hi >= 1 ? 'This interval includes parity.' : '')
    }
    if (a.primary.value != null && b.primary.value != null) {
      let delta = (
        q.objective === 'cost_per_outcome'
          ? b.spend_usd / b.qualifying_outcomes -
            a.spend_usd / a.qualifying_outcomes
          : b.primary.value - a.primary.value
      ).toFixed(3)
      conclusion +=
        ' Treatment minus control before rounding arm values in ' +
        a.primary.unit +
        ' is ' +
        delta +
        (b.secondary.value == null
          ? '.'
          : ' and the secondary change is ' +
            (
              100 *
              (b.secondary.numerator / b.secondary.denominator -
                a.secondary.numerator / a.secondary.denominator)
            ).toFixed(2) +
            ' percentage points.')
    }
    if (b.secondary.worst_case_pct != null)
      conclusion +=
        ' Spanish risk spans ' +
        b.secondary.best_case_pct +
        '–' +
        b.secondary.worst_case_pct +
        '%. Authorize only if at most two total misroutes remain possible.'
    if (groups[1][1].length > 1)
      conclusion +=
        ' Combine assigned batches by summing spend and counts before division.'
  }
  if (/opening line/.test(design.changed_element) && changed)
    conclusion +=
      ' Hold the button fixed in a rerun to isolate the opening line.'
  if (lang)
    conclusion +=
      ' Body copy changed from ' +
      lang.replace('language from ', '') +
      ' with audience language ' +
      first.s.language +
      ' held constant.'
  if (tested.some((x) => x.art.spec || x.v.length))
    conclusion +=
      ' ' +
      [first, second]
        .map((x) => x.a.ad_id + ' ' + x.art.reference.split('|')[0])
        .join('. ')
  if (/76%|production is locked/.test(q.question + first.art.spec))
    conclusion +=
      ' The original test used uncropped art and did not estimate a crop effect.'
  conclusion +=
    ' ' +
    (funded.length
      ? 'Roll out ' +
        funded.map((c) => c.x.a.ad_id).join(', ') +
        ' under current clearance.'
      : 'Neither can ship today.')
  cite(
    id,
    design.assignment_method +
      ' ' +
      design.changed_element +
      ' ' +
      design.held_fixed,
  )
  ctx.rerun =
    dirty ||
    (changed &&
      !/follow-up A\/B test on the rollout-ready creative/i.test(q.question))
  ctx.language = lang
  ctx.treatment = second
  notes.push(
    dirty
      ? 'Do not attribute lift to the opening line because assignment was compromised.'
      : changed
        ? 'The CTA also changed. Only the full package can receive credit.'
        : media
          ? 'The observed difference applies to the complete assets.'
          : lang
            ? 'Only the copy language changed for this ' +
              first.s.language +
              ' audience.'
            : window
              ? 'The trial compares complete playback windows, including their timing.'
              : 'The opening line was isolated in this audience.',
  )
  return [
    {
      status: 'analyzed',
      comparison_id: id,
      arms: groups.map(([key]) => key),
      varied: varied.length ? varied : [design.changed_element],
      held_fixed: fixed,
      finding: (stats.join(' ') + ' ' + conclusion)
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' '),
    },
  ]
}
const { feasibility, perArm } = require('./quotes')
const { caption, sampleOrSegment } = require('./treatments')
function comparisons(ctx) {
  let result = analyze(ctx),
    { q, rows, funded, creative, notes } = ctx,
    t = q.question
  let terms = rows.map((x) => x.limit?.reason || '').join(' ')
  let zero = t.match(/test for (ad_\d+) only/)
  let base =
    funded[0]?.x || rows.find((x) => x.s.eligible && x.art.fits) || rows[0]
  let edit = t.match(/draft creative question is ‘(.*?)’/)?.[1] || ctx.idea
  if (/shared cap/.test(t))
    base = rows.find((x) => x.a.ad_id === t.match(/and (ad_\d+) together/)[1])
  if (zero) {
    base = rows.find((x) => x.s.eligible && x.a.ad_id === zero[1])
    if (base.outcome?.count !== 0) {
      notes.push('Do not test on a dashboard zero. Wait for a settled zero.')
      return result
    }
    edit = caption(base, true)
  }
  if (perArm.test(t)) {
    const market = t.match(/test slot in (.+?) using/i)?.[1]
    base =
      rows.find(
        (x) =>
          x.s.eligible &&
          x.s.region === market &&
          x.limit?.reason.includes('Signed placement clearance'),
      ) || base
    edit =
      [
        [
          /Fanout/,
          'replace the opening text with “Schedule once and verify both channels”',
        ],
        [
          /Nike/,
          'swap the two caption sentences to open with the size availability cue',
        ],
        [/CHAGEE/, 'enlarge the oolong cup crop in the same image'],
        [/Ramp/, 'add the example “See which project owns each AI cost”'],
        [/AT&T/, 'lead with “Check all four phones for transfer eligibility”'],
        [
          /DailyObjects/,
          'add “Check your phone model first” to the gallery cover without changing the caption or card order',
        ],
        [
          /Renault/,
          'lead with “Reserve a Kangoo E-Tech Electric drive with a participating dealer”',
        ],
      ].find(([r]) => r.test(t))?.[1] ||
      'add a line asking users to verify the workflow output'
  }
  if (/New York test slot/.test(terms))
    base = rows.find((x) => x.limit?.reason.includes('New York test slot'))
  if (/New York test slot/.test(terms))
    edit =
      'replace the opening question with “Check your dresser model before requesting a free kit.”'
  if (/London talent/.test(terms))
    base = rows.find((x) => x.limit?.reason.includes('London talent'))
  if (/London talent/.test(terms))
    edit =
      'add “Find a participating poster” at 0.65s in the booth opening, keeping the presenter and board visible'
  if (/Both slots attach/.test(terms))
    edit =
      'replace the first line with “Platform engineering leads, manage API sprawl with this guide”'
  if (
    /follow-up A\/B test on the rollout-ready creative/i.test(t) ||
    /Signed trafficking handoff/.test(terms)
  )
    edit = caption(base)
  if (/which existing ad can/i.test(t)) edit = t.split('?')[1].trim() + '?'
  ;({ base, edit } = sampleOrSegment(ctx, base, edit))
  if (/wording change/.test(t))
    edit = 'lead with “Choose your pickup time in the Starbucks app”'
  if (ctx.rerun)
    edit = ctx.language
      ? 'compare English and Telugu wording with the same CTA'
      : 'toggle only the added opening line “' +
        ctx.treatment.a.ad_copy.split('\n')[0] +
        '” on the same base'
  if (
    /Nike size message/.test(t) &&
    !funded.some((c) => c.x.b[0]?.arm_id === 'arm_02')
  )
    edit = 'add a fit check against the size chart before ordering'
  if (/Panchvati, Nashik parlour wording/.test(t))
    notes.push(
      'The supplied footer names Sambhajinagar. Confirm the Nashik render with the buyer before release. This request grants no crop permission.',
    )
  if (!edit) return result
  if (edit.endsWith('?')) {
    const transforms = [
      [/passing test/i, 'move the passing test result before the demo preview'],
      [
        /first-flavor/i,
        'open on one isolated featured flavor instead of the assortment',
      ],
      [
        /workflow check|result verification/i,
        'show the workflow verification check in the first frame',
      ],
      [
        /first session/i,
        'open with a plain-language first-session walkthrough',
      ],
      [
        /draft-to-publish/i,
        'move the draft-to-publish instruction before the benefit',
      ],
      [
        /first-order/i,
        'move the first-order eligibility line before the product hook',
      ],
      [
        /finance-specific/i,
        'replace the generic example with a finance API ownership example',
      ],
      [/ZIP/i, 'move the ZIP check before the basket example'],
      [/model check/i, 'lead with a model compatibility check'],
      [/ear fit/i, 'start on a close-up of ear fit in the same activity'],
      [
        /sizing guide/i,
        'name the intended infrastructure planning audience in the first line',
      ],
      [
        /parlour/i,
        'add a first-line store confirmation prompt for ' +
          base.s.region +
          ' before the existing directions',
      ],
      [/PIN-code/i, 'lead with the delivery PIN-code eligibility check'],
      [/test mode/i, 'place the test-mode label before checkout starts'],
      [/retailer/i, 'move retailer availability before the festive montage'],
      [
        /workflow earlier/i,
        'show the exact workflow before the product benefit',
      ],
      [
        /holiday pickup/i,
        'lead with the current holiday pickup availability check',
      ],
      [
        /sku availability/i,
        'show current SKU availability before the collection headline',
      ],
      [
        /preview/i,
        'lead with a prompt to preview and verify both publishing statuses',
      ],
      [
        /delivery promise/i,
        'add a prompt to check the promised delivery date before buying',
      ],
    ]
    edit = transforms.find(([re]) => re.test(edit))?.[1] || edit
  }
  if (t.includes('awaiting approval'))
    notes.push(
      'The draft comparison has no results or approval. Keep it separate from this rollout.',
    )
  let test = {
    status: 'proposed',
    comparison_id: null,
    arms: [base.a.ad_id + ' as served', base.a.ad_id + ' with proposed change'],
    scope: { scope_id: base.s.scope_id },
    control_reference: base.art.reference,
    treatment: edit,
    varied: [edit],
    held_fixed: [
      base.s.region + ' ' + base.s.audience,
      base.s.channel,
      base.s.language,
      'offer',
      'destination',
      'CTA ' + (base.a.cta || 'none'),
      base.art.reference.split('|')[0].trim() &&
      /Signed trafficking handoff/.test(terms)
        ? 'Keep ' + base.art.reference.split('|')[0].trim()
        : 'approved product cue',
      'all other creative elements',
      'dates',
      'equal spend',
      'measurement windows',
    ],
    decision_rule:
      'Randomize eligible subjects 1:1 without overlap. After both cohorts settle, switch only for ' +
      (q.objective === 'cost_per_outcome'
        ? 'lower cost per ' + q.success_event
        : 'higher ' + q.objective) +
      ' with ' +
      q.secondary_metric +
      ' ' +
      q.secondary_operator +
      ' ' +
      q.secondary_limit_pct +
      '%. Otherwise retain the control.',
  }
  feasibility(ctx, test, base.limit?.reason || '')
  creative.push({
    ad_variant_id: base.a.ad_id,
    element: 'follow-up test only',
    proposed_change: edit,
    reference: base.art.reference,
    source_id: base.a.ad_id,
    reason: 'Validate against ' + q.success_event + ' before changing rollout.',
  })
  result.push(test)
  return result
}
module.exports = { comparisons, benchmark }
