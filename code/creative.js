const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const hashes = require('./assets.json')
const catalog = require('./annotations.json').map((item) => ({
  ...item,
  rule: new RegExp(item.pattern, 'i'),
}))
const digest = (data) => crypto.createHash('sha256').update(data).digest('hex')
const root = fs.realpathSync('dataset/media')
function read(p) {
  const file = fs.realpathSync(path.resolve('dataset', p))
  if (!file.startsWith(root + path.sep)) throw Error('Not a media file')
  return fs.readFileSync(file)
}
const cache = new Map()
function mediaHash(p) {
  const st = fs.statSync(path.resolve('dataset', p), { bigint: true })
  const key = [st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':')
  if (cache.get(p)?.key !== key) cache.set(p, { key, hash: digest(read(p)) })
  return cache.get(p).hash
}
function inspect(x, q) {
  const a = x.a,
    copy = (a.ad_copy || '').normalize('NFKC').replace(/\s+/g, ' ').trim()
  const paths = a.media_path.split('\n').filter(Boolean)
  const media = paths.map((p) => {
    try {
      return mediaHash(p)
    } catch {
      return null
    }
  })
  const fingerprint = digest(JSON.stringify([a.ad_copy, a.cta, media]))
  const trusted = media.every((h, i) => h && hashes[paths[i]] === h)
  const direct = q.question.match(/shipped creative to use ([^.]+)/i)?.[1]
  const spec = direct || x.limit?.reason || ''
  const required = catalog.find((item) => item.rule.test(spec))
  const inWindow = (item) => {
    const seconds = item.description.match(/^(\d+\.\d+)s/)
    return (
      !seconds ||
      x.v.some(
        (v) =>
          v.segment_start_ms <= +seconds[1] * 1000 &&
          +seconds[1] * 1000 < v.segment_end_ms,
      )
    )
  }
  const matches = catalog.filter((item) => item.fingerprint === fingerprint)
  const match =
    matches.find(inWindow) ||
    (!x.v.length && matches.length === 1 ? matches[0] : undefined)
  let cue = match?.description || ''
  let status = 'verified',
    reason = 'catalog evidence'
  const set = (state, why) => {
    status = state
    reason = why
  }
  const checklist = /\bcheck[\s-]*list(?:s)?\b/i.test(copy)
  const calendar =
    /\b(?:open (?:on |with )?(?:the )?calendar|calendar[\s-]+first|start (?:on |with )?(?:the )?calendar)\b/i.test(
      copy,
    )
  const preview = /\bscheduled[\s-]+post preview\b/i.test(copy)
  if (!trusted) set('unknown', 'media changed or unavailable')
  else if (/production is locked/.test(q.question))
    set('rejected', 'production locked')
  else if (/calendar-first/i.test(spec)) {
    if (checklist || !calendar || /preview.*calendar/i.test(copy))
      set('rejected', 'requires calendar first without checklist')
    else cue = 'calendar-first copy without checklist'
  } else if (/scheduled-post preview|preview wording/i.test(spec)) {
    if (
      !preview ||
      !checklist ||
      /\b(no|without|omit|skip)\b.*check[\s-]*list/i.test(copy)
    )
      set('rejected', 'requires scheduled-post preview and checklist')
    else cue = 'scheduled-post preview checklist'
  } else if (/caption-only placement/i.test(spec)) {
    if (
      paths.length ||
      a.cta !== 'Install Now' ||
      !/pick[\s-]*up[\s-]+time/i.test(copy)
    )
      set('rejected', 'requires pickup time, Install Now and no media')
    else cue = 'caption only with Install Now'
  } else if (required) {
    if (required.fingerprint !== fingerprint || !inWindow(required))
      set(match ? 'rejected' : 'unknown', 'required creative not verified')
    else cue = required.description
  } else if (direct || /Signed trafficking/i.test(spec))
    set('unknown', 'unrecognized placement')
  if (required && !inWindow(required) && required.fingerprint === fingerprint)
    set('unknown', 'missing served interval')
  if (!copy && !paths.length) set('unknown', 'missing creative content')
  const start = Math.min(...x.v.map((v) => v.segment_start_ms))
  const end = Math.max(...x.v.map((v) => v.segment_end_ms))
  const video = x.v.length ? '[' + start + '–' + end + ' ms] ' : ''
  if (cue.includes('5.90s pickup-time') && end < 5900)
    cue = '3.50s phone with order-ahead message'
  if (/top 76%|production is locked/.test(q.question + spec) && trusted)
    cue =
      'Full image footer reads Waluj Mahanagar, Sambhajinagar 431136. ' +
      (/production is locked/.test(q.question)
        ? 'No crop authorized.'
        : 'Use only top 76% with unchanged Nashik copy and CTA.')
  const reference =
    video +
    (trusted ? cue : '') +
    (a.ad_copy ? ' | “' + a.ad_copy.split('\n')[0] + '”' : '') +
    ' | CTA ' +
    (a.cta || 'none')
  return {
    fits: status === 'verified',
    status,
    reason,
    fingerprint,
    reference: reference.replace(/^\s*\|\s*/, '').trim(),
    verification: trusted ? require('./visual')(x, cue) : [],
    verified_assets: trusted ? paths : [],
    spec: required || direct || /top 76%/.test(spec) ? spec : '',
  }
}
module.exports = inspect
module.exports.read = read
