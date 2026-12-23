const $ = (id) => document.getElementById(id)
let db = null
let count = 0

export function openStore() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('shutter', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('media', { keyPath: 'name' })
    r.onsuccess = () => {
      db = r.result
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist()
      ok()
    }
    r.onerror = () => bad(r.error)
  })
}

function run(mode, fn) {
  return new Promise((ok, bad) => {
    const r = fn(db.transaction('media', mode).objectStore('media'))
    r.onsuccess = () => ok(r.result)
    r.onerror = () => bad(r.error)
  })
}

export function fileName(ext) {
  const d = new Date()
  const p = (x, n = 2) => String(x).padStart(n, '0')
  return 'SHUTTER_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '_' + p(d.getMilliseconds(), 3) + '.' + ext
}

export async function addItem(ext, blob) {
  await run('readwrite', (s) => s.put({ name: fileName(ext), at: Date.now(), blob }))
  return refreshCount()
}

export const itemCount = () => count

export async function refreshCount() {
  const all = (await run('readonly', (s) => s.getAll())).sort((a, b) => a.at - b.at)
  count = all.length
  $('n').textContent = count + ' saved here'
  const last = all[all.length - 1]
  if (last && last.blob.type.startsWith('image/')) $('thumb').src = URL.createObjectURL(last.blob)
  if (!last) $('thumb').removeAttribute('src')
  return count
}

export async function clearAll() {
  await run('readwrite', (s) => s.clear())
  return refreshCount()
}

export async function saveAll() {
  const all = (await run('readonly', (s) => s.getAll())).sort((a, b) => a.at - b.at)
  if (!all.length) return alert('Nothing to save yet.')
  const files = all.map((x) => new File([x.blob], x.name, { type: x.blob.type }))
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files })
      if (confirm('Saved? Remove ' + files.length + ' item(s) from this page?')) await clearAll()
    } catch (e) {}
    return
  }
  for (const f of files) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(f)
    a.download = f.name
    a.click()
    await new Promise((r) => setTimeout(r, 300))
  }
}
