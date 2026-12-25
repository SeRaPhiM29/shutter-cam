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
const lk = { heard: 0, up: false, timer: null, page: '', wv: null, onWatch: null }
const majMin = (s) => String(s).split('.').slice(0, 2).join('.')

export function watchInfo() {
  if (lk.wv === null) return { seen: false, ver: '', match: true, label: '' }
  const match = !!lk.wv && majMin(lk.wv) === majMin(lk.page)
  const label = !lk.wv ? 'Old watch app' : match ? 'Watch' : 'Watch v' + majMin(lk.wv) + ' \u2260 page v' + majMin(lk.page)
  return { seen: true, ver: lk.wv, match, label }
}

function paintLink() {
  const live = lk.up && lk.heard && Date.now() - lk.heard < SEEN_MS
  const w = watchInfo()
  $('link').classList.toggle('live', !!live && w.match)
  $('link').classList.toggle('warn', !!live && !w.match)
  $('link').classList.toggle('down', !lk.up)
  $('link-t').textContent = !lk.up ? 'Offline' : live ? w.label || 'Watch' : lk.heard ? 'Watch idle' : 'Waiting for watch'
}

function setLink(up) {
  lk.up = up
  if (!lk.timer) lk.timer = setInterval(paintLink, 5000)
  paintLink()
}

function heard(m) {
  lk.heard = Date.now()
  const wv = m && typeof m.wv === 'string' ? m.wv : ''
  const changed = wv !== lk.wv
  lk.wv = wv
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

export async function listen(key, onCommand, pageVersion, onWatch) {
  lk.page = pageVersion || ''
  lk.onWatch = onWatch || null
  const seen = new Set()
  let fails = 0
  while (true) {
    try {
      setLink(true)
      const r = await fetch(RELAY + '/' + key + '-c', { cache: 'no-store' })
      if (!r.ok) throw new Error('relay ' + r.status)
      const m = JSON.parse(await r.text())
      fails = 0
      heard(m)
      if (Date.now() - m.sent > STALE_MS || seen.has(m.id)) continue
      seen.add(m.id)
      onCommand(m)
    } catch (e) {
      fails += 1
      setLink(false)
      await sleep(Math.min(3000, 300 * fails))
    }
  }
}
