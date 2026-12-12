// Creative hypotheses, selected by brand and observed cue. These are proposed
// caption edits, never evidence that the treatment has run or is approved.
const lines = {
  JBL: [
    /outdoor run/,
    'Training outside? Check the fit before you run.',
    'Look closely at where the clip rests on your ear.',
  ],
  Nike: [
    /white Air/,
    'Looking for the white pair? Check your usual size.',
    'Check the fit of the black pair against the size guide.',
  ],
  'Hershey’s': [
    /train rider/,
    'Which Creme Bar would you take on your commute?',
    'Look for Salted Caramel Creme at participating stores.',
  ],
  Apple: [
    /black phone/,
    'Know your phone model? Check its condition next.',
    'Have your current device ready for the condition check.',
  ],
  Lovable: [
    /group chat/,
    'Turn a shift request into a workflow you can publish.',
    'Verify the published schedule by opening its URL.',
  ],
  'AT&T': [
    /Same phones/,
    'Keeping your phones? Check all four for eligibility.',
    'The displayed starting price assumes four lines.',
  ],
  Samsung: [
    /seated cast/,
    'Thinking of switching to a foldable phone?',
    'See Quick Share on the unfolded screen.',
  ],
  Postman: [
    /general API/,
    'For engineering managers planning an API governance review.',
    'For engineering teams working in financial services.',
  ],
  Cursor: [
    /green sweater/,
    'What should you verify before submitting a change?',
    'Run the assigned tests before sending your review.',
  ],
  Starbucks: [
    /short cut/,
    'On a short break? Plan your pickup before leaving.',
    'Choose a pickup time that fits your next break.',
  ],
  GitHub: [
    /setup modal/,
    'Check the automation trigger before your first run.',
    'Verify the Highlights section against the assigned changes.',
  ],
  IKEA: [
    /tilted/,
    'Open drawers can tip a dresser. Check your model.',
    'Find the model name on your dresser before applying.',
  ],
  Stripe: [
    /example checkout/,
    'Before choosing a payment method, confirm test mode.',
    'Practise with your assigned test link before taking live payments.',
  ],
  Flipkart: [
    /Telugu first-order/,
    'ముందుగా మీ పిన్‌కోడ్‌కు డెలివరీ ఉందో చూసుకోండి.',
    'Check delivery to your PIN code before choosing a style.',
  ],
  Amazon: [
    /family sharing/,
    'Planning the next family meal? Start with your delivery ZIP.',
    'Restocking your kitchen? Check delivery to your ZIP first.',
  ],
}
const recovery = {
  NVIDIA:
    'Planning infrastructure? Download the AI factory guide to review system choices.',
  Fanout: 'Check that your announcement is live on both assigned channels.',
  Ramp: 'Bring your AI cost questions to a Token Spend Management demo.',
  Lovable: 'Open the published URL to check that your workflow works.',
  'AT&T': 'Check all four phones for eligibility before transferring numbers.',
  Renault:
    'Choose a participating dealer for a Kangoo E-Tech Electric test drive.',
  Cursor: 'Run the starter tests before submitting the assigned review.',
  CHAGEE: 'Choose your tiramisu tea and check pickup at your shop.',
  Cadbury: 'Find a participating Secret Santa poster to start your gift claim.',
  Stripe: 'Complete a practice checkout using the assigned test-mode link.',
}
function caption(x, zero = false) {
  const { a, art } = x
  const entry = lines[a.brand]
  const line = zero
    ? recovery[a.brand]
    : entry?.[entry[0].test(art.reference.split('|')[0]) ? 1 : 2]
  if (!line || a.ad_copy?.includes(line))
    throw Error('Review the proposed caption for ' + a.ad_id)
  return 'Prepend only “' + line + '” to the existing caption.'
}
function sampleOrSegment(ctx, base, edit) {
  const { q, rows, cite, notes, creative } = ctx,
    t = q.question
  if (/opening-shot test|playbacks at the start|clip itself/i.test(t)) {
    base = rows.find(
      (x) =>
        x.s.eligible &&
        x.v.length &&
        x.s.region === 'Seattle' &&
        x.a.media_path.includes('scheduled-pickup'),
    )
    const opening = base.v.find((v) => v.segment_start_ms === 0)
    const target = /selector|clip itself/i.test(t)
      ? base.v.find((v) => v.segment_start_ms === 4000)
      : base.v
          .filter((v) => v.playbacks_at_start)
          .sort(
            (a, b) =>
              b.cta_clicks / b.playbacks_at_start -
              a.cta_clicks / a.playbacks_at_start,
          )[0]
    const range = (v) =>
      (v.segment_start_ms / 1000).toFixed(3) +
      '–' +
      (v.segment_end_ms / 1000).toFixed(3) +
      's'
    const rate = (v) =>
      range(v) +
      ' had ' +
      v.cta_clicks +
      '/' +
      v.playbacks_at_start +
      ' (' +
      ((100 * v.cta_clicks) / v.playbacks_at_start).toFixed(2) +
      ' per 100 starts)'
    edit =
      'Open with the ' +
      range(target) +
      (target.segment_start_ms === 4000
        ? ' pickup-time selector'
        : ' “Order ahead in the app” phone shot') +
      ' and retain the rest of the sequence in order.'
    notes.push(
      'CTA clicks at ' +
        rate(opening) +
        '. The segment at ' +
        rate(target) +
        '. Later viewers are self-selected. Use this only to choose a test.',
    )
  }
  if (/testable sentence.*starter tests/i.test(t))
    edit =
      'Add “Run the starter tests after editing and submit your review only when they pass.”'
  if (/single-cup framing/i.test(t))
    edit =
      'Show two identical oolong cups instead of one. Keep drink, background, cup scale, lighting and copy fixed.'
  if (/verification-message test|sentence about verification/i.test(t))
    edit =
      'Change only the second sentence to “Verify the generated release notes against the assigned changes before finishing.”'
  if (/Meesho.*free delivery/i.test(t)) {
    const peer = require('./data').db.ads.find(
      (a) =>
        a.ad_source === 'peer' &&
        a.brand === 'Meesho' &&
        /Free Delivery/i.test(a.ad_copy),
    )
    cite(peer.ad_id, peer.brand + ' copy: ' + peer.ad_copy)
    edit =
      'Add “Check delivery charges for your PIN code before you order.” Do not promise free delivery.'
    notes.push(
      'Meesho bundles free delivery with up to 35% off, cash on delivery and easy returns. No matched audience and window establish a transferable delivery effect.',
    )
    creative.push({
      ad_variant_id: base.a.ad_id,
      element: 'delivery wording',
      source_id: peer.ad_id,
      reference: peer.ad_copy,
      proposed_change: edit,
      reason: 'Test delivery clarity without importing the peer discount.',
    })
  }
  return { base, edit }
}
module.exports = { caption, sampleOrSegment }
