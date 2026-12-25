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

function setLink(on, text) {
  $('link').classList.toggle('live', on)
  $('link').classList.toggle('down', !on)
  $('link-t').textContent = text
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

export async function listen(key, onCommand) {
  const seen = new Set()
  let fails = 0
  while (true) {
    try {
      setLink(true, 'Watch')
      const r = await fetch(RELAY + '/' + key + '-c', { cache: 'no-store' })
      if (!r.ok) throw new Error('relay ' + r.status)
      const m = JSON.parse(await r.text())
      fails = 0
      if (Date.now() - m.sent > STALE_MS || seen.has(m.id)) continue
      seen.add(m.id)
      onCommand(m)
    } catch (e) {
      fails += 1
      setLink(false, 'Offline')
      await sleep(Math.min(3000, 300 * fails))
    }
  }
}
