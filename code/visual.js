const ocr = require('./ocr.json')
// OCR can corroborate lettering. Never infer absence from a failed read.
module.exports = function verify(x, cue) {
  const assets = x.a.media_path.split('\n').filter(Boolean),
    matches = []
  const tokens = new Set(
    (cue + ' ' + (x.a.ad_copy || '')).toLowerCase().match(/[a-z0-9]{4,}/g),
  )
  for (const path of assets) {
    for (const [id, text] of Object.entries(ocr)) {
      const [p, t] = id.split('@')
      if (p !== path || !text) continue
      if (
        t &&
        x.v.length &&
        !x.v.some((v) => v.segment_start_ms <= +t && v.segment_end_ms > +t)
      )
        continue
      const words = [...tokens].filter((w) => text.toLowerCase().includes(w))
      if (words.length) matches.push({ id, words })
    }
  }
  return {
    method: assets.length
      ? matches.some((m) => m.words.length >= 2)
        ? 'visual review with OCR overlap'
        : 'asset annotation or catalog only'
      : 'catalog text',
    matches,
  }
}
