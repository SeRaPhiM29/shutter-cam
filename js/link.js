const RELAY = 'https://ppng.io'
const STALE_MS = 6000
const $ = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function getKey() {
  const fromLink = (location.hash.match(/k=([a-z0-9]{16,64})/) || [])[1]
  if (fromLink) localStorage.setItem('shutterKey', fromLink)
  return fromLink || localStorage.getItem('shutterKey')
}

export function keyFromText(s) {
  const t = String(s || '').trim()
  const m = t.match(/[#&?]k=([a-z0-9]{16,64})/) || t.match(/^([a-z0-9]{16,64})$/)
  if (!m) return null
  localStorage.setItem('shutterKey', m[1])
  return m[1]
}

const SEEN_MS = 60000
const OK_AFTER_MS = 2500
const lk = {
  heard: 0,
  up: false,
  other: false,
  quiet: false,
  shownOther: false,
  timer: null,
  page: '',
  wv: null,
  sv: '',
  onWatch: null,
  onLink: null,
  ctl: null,
  on: false,
  claimAt: 0,
  abortedAt: 0,
  wake: null,
  stopped: false,
  bc: null,
  me: Math.random().toString(36).slice(2, 10),
  log: [],
}
const LOG_MAX = 8
const p2 = (x) => String(x).padStart(2, '0')

function logEv(ev, m) {
  const d = new Date()
  const s = (v) => (typeof v === 'string' && v ? v : '-')
  const age = m && typeof m.sent === 'number' ? Date.now() - m.sent + 'ms' : '-'
  lk.log.unshift([p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()), ev, s(m && m.cmd), s(m && m.wv), s(m && m.sv), age].join(' '))
  lk.log.length = Math.min(lk.log.length, LOG_MAX)
  const el = $('set-log')
  if (el) el.textContent = lk.log.join('\n')
}

export const linkLog = () => lk.log.slice()
const majMin = (s) => String(s).split('.').slice(0, 2).join('.')
const visible = () => document.visibilityState !== 'hidden'
const canListen = () => !lk.stopped && !lk.quiet && visible()

export const linkInfo = () => ({ up: lk.up, other: lk.other || lk.quiet, listening: !!lk.ctl })

export function watchInfo() {
  if (lk.wv === null) return { seen: false, ver: '', sv: '', match: true, label: '' }
  const match = !!lk.wv && majMin(lk.wv) === majMin(lk.page)
  const label = !lk.wv ? 'Old watch app' : match ? 'Watch' : 'Watch v' + majMin(lk.wv) + ' \u2260 page v' + majMin(lk.page)
  return { seen: true, ver: lk.wv, sv: lk.sv, match, label }
}

function paintLink() {
  const other = lk.other || lk.quiet
  const live = !other && lk.up && lk.heard && Date.now() - lk.heard < SEEN_MS
  const w = watchInfo()
  $('link').classList.toggle('live', !!live && w.match)
  $('link').classList.toggle('warn', !!live && !w.match)
  $('link').classList.toggle('down', !lk.up || other)
  $('link-t').textContent = other ? 'Other Shutter tab' : !lk.up ? 'Offline' : live ? w.label || 'Watch' : lk.heard ? 'Watch idle' : 'Waiting for watch'
  const hint = $('set-link')
  if (hint) hint.textContent = other ? 'Another Shutter page has the watch link. Close other Shutter tabs (Safari tabs and the Home Screen app) and keep only this one open.' : ''
  if (other !== lk.shownOther) {
    lk.shownOther = other
    if (lk.onLink) lk.onLink(linkInfo())
  }
}

function setLink(up, other) {
  lk.up = up
  lk.other = !!other
  if (!lk.timer) lk.timer = setInterval(paintLink, 5000)
  paintLink()
}

function poke() {
  const w = lk.wake
  lk.wake = null
  if (w) w()
}

function stopGet() {
  lk.on = false
  if (!lk.ctl) return false
  lk.ctl.abort()
  lk.ctl = null
  lk.abortedAt = Date.now()
  return true
}

function post(msg) {
  try {
    if (lk.bc) lk.bc.postMessage(msg)
  } catch (e) {}
}

function release() {
  if (!stopGet()) return
  logEv('abort')
  post({ release: lk.me })
}

function onPeer(d) {
  if (!d || typeof d !== 'object') return
  if (d.claim && d.claim !== lk.me) {
    if (lk.on && Date.now() - lk.claimAt < 1000 && lk.me > d.claim) return
    lk.quiet = true
    if (stopGet()) logEv('claim-lost')
    paintLink()
  } else if (d.release && d.release !== lk.me && lk.quiet && visible()) {
    setTimeout(() => {
      if (!lk.quiet || !visible()) return
      lk.quiet = false
      paintLink()
      poke()
    }, 50 + Math.random() * 350)
  }
}

function wireLink() {
  document.addEventListener('visibilitychange', () => {
    if (!visible()) return release()
    lk.quiet = false
    paintLink()
    poke()
  })
  window.addEventListener('pagehide', () => {
    lk.stopped = true
    release()
  })
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return
    lk.stopped = false
    lk.quiet = false
    poke()
  })
  if (!('BroadcastChannel' in window)) return
  try {
    lk.bc = new BroadcastChannel('shutter-link')
    lk.bc.onmessage = (e) => onPeer(e.data)
  } catch (e) {}
}

function heard(m) {
  lk.heard = Date.now()
  const wv = m && typeof m.wv === 'string' ? m.wv : ''
  const sv = m && typeof m.sv === 'string' ? m.sv : ''
  const changed = wv !== lk.wv || sv !== lk.sv
  lk.wv = wv
  lk.sv = sv
  paintLink()
  if (changed && lk.onWatch) lk.onWatch(watchInfo())
}

export async function reply(key, id, body) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(RELAY + '/' + key + '-a-' + id, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(Object.assign({ id }, body)),
      })
      if (r.ok) return
    } catch (e) {}
    await sleep(400)
  }
}

export async function listen(key, onCommand, pageVersion, onWatch, onLink) {
  lk.page = pageVersion || ''
  lk.onWatch = onWatch || null
  lk.onLink = onLink || null
  wireLink()
  const seen = new Set()
  let fails = 0
  while (true) {
    if (!canListen()) {
      await new Promise((ok) => (lk.wake = ok))
      continue
    }
    if (!lk.on) {
      lk.on = true
      lk.claimAt = Date.now()
      post({ claim: lk.me })
      await sleep(250)
      if (!canListen()) continue
    }
    const ctl = new AbortController()
    lk.ctl = ctl
    setLink(true, lk.other)
    const okTimer = setTimeout(() => setLink(true, false), OK_AFTER_MS)
    try {
      const r = await fetch(RELAY + '/' + key + '-c', { cache: 'no-store', signal: ctl.signal })
      if (r.status === 400) {
        clearTimeout(okTimer)
        await r.text().catch(() => '')
        if (lk.ctl === ctl) lk.ctl = null
        fails = 0
        logEv('400')
        if (Date.now() - lk.abortedAt > 1500) setLink(true, true)
        await sleep(1000)
        continue
      }
      if (!r.ok) throw new Error('relay ' + r.status)
      const txt = await r.text()
      clearTimeout(okTimer)
      if (lk.ctl === ctl) lk.ctl = null
      fails = 0
      setLink(true, false)
      let m = null
      try {
        m = JSON.parse(txt)
      } catch (e) {}
      if (!m || typeof m !== 'object') {
        logEv('error')
        continue
      }
      if (Date.now() - m.sent > STALE_MS) {
        logEv('stale', m)
        continue
      }
      if (seen.has(m.id)) {
        logEv('dup', m)
        continue
      }
      seen.add(m.id)
      logEv('msg', m)
      heard(m)
      onCommand(m)
    } catch (e) {
      clearTimeout(okTimer)
      if (lk.ctl === ctl) lk.ctl = null
      if (ctl.signal.aborted) continue
      logEv('error')
      fails += 1
      setLink(false, false)
      await sleep(Math.min(3000, 300 * fails))
    }
  }
}
