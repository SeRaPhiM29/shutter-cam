const RELAY = 'https://ppng.io'
const STALE_MS = 6000
const $ = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function getKey() {
  const fromLink = (location.hash.match(/k=([a-z0-9]{16,64})/) || [])[1]
  if (fromLink) localStorage.setItem('shutterKey', fromLink)
  return fromLink || localStorage.getItem('shutterKey')
}

function setLink(on, text) {
  $('dot').style.background = on ? '#66bb6a' : '#ef5350'
  $('link').textContent = text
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
      setLink(true, fails ? 'Watch link: reconnecting...' : 'Watch link: listening')
      const r = await fetch(RELAY + '/' + key + '-c', { cache: 'no-store' })
      if (!r.ok) throw new Error('relay ' + r.status)
      const m = JSON.parse(await r.text())
      fails = 0
      if (Date.now() - m.sent > STALE_MS || seen.has(m.id)) continue
      seen.add(m.id)
      setLink(true, 'Watch link: got ' + m.cmd)
      onCommand(m)
    } catch (e) {
      fails += 1
      setLink(false, 'Watch link: offline (' + (e.message || e) + ')')
      await sleep(Math.min(3000, 300 * fails))
    }
  }
}
