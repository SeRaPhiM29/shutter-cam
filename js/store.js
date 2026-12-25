let db = null
const listeners = []

export function onChange(fn) {
  listeners.push(fn)
}

async function changed() {
  const items = await listMedia()
  listeners.forEach((fn) => fn(items))
  return items.length
}

export function openStore() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('shutter', 2)
    r.onupgradeneeded = () => {
      const d = r.result
      if (!d.objectStoreNames.contains('media')) d.createObjectStore('media', { keyPath: 'name' })
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: ['rid', 'i'] })
    }
    r.onsuccess = () => {
      db = r.result
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist()
      ok()
    }
    r.onerror = () => bad(r.error)
  })
}

function req(name, mode, fn) {
  return new Promise((ok, bad) => {
    const r = fn(db.transaction(name, mode).objectStore(name))
    r.onsuccess = () => ok(r.result)
    r.onerror = () => bad(r.error)
  })
}

export function fileName(ext, prefix = 'SHUTTER') {
  const d = new Date()
  const p = (x, n = 2) => String(x).padStart(n, '0')
  const t = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
  return prefix + '_' + t + '_' + p(d.getMilliseconds(), 3) + '.' + ext
}

export async function addMedia(item, prefix) {
  const rec = Object.assign({ name: fileName(item.ext, prefix), at: Date.now(), size: item.blob.size }, item)
  await req('media', 'readwrite', (s) => s.put(rec))
  return changed()
}

export async function listMedia() {
  return (await req('media', 'readonly', (s) => s.getAll())).sort((a, b) => a.at - b.at)
}

export async function deleteMedia(names) {
  await new Promise((ok, bad) => {
    const t = db.transaction('media', 'readwrite')
    names.forEach((n) => t.objectStore('media').delete(n))
    t.oncomplete = ok
    t.onerror = () => bad(t.error)
  })
  return changed()
}

export const refresh = changed

export function putChunk(rid, i, blob, type) {
  return req('chunks', 'readwrite', (s) => s.put({ rid, i, blob, type, at: Date.now() }))
}

function chunkRange(rid) {
  return IDBKeyRange.bound([rid, 0], [rid, Number.MAX_SAFE_INTEGER])
}

export async function takeChunks(rid) {
  const parts = await req('chunks', 'readonly', (s) => s.getAll(chunkRange(rid)))
  const type = (parts[0] && parts[0].type) || 'video/mp4'
  const first = parts.length ? parts[0].at : Date.now()
  const last = parts.length ? parts[parts.length - 1].at : Date.now()
  return { blob: new Blob(parts.map((p) => p.blob), { type }), type, secs: Math.max(1, Math.round((last - first) / 1000) + 1) }
}

export function dropChunks(rid) {
  return req('chunks', 'readwrite', (s) => s.delete(chunkRange(rid)))
}

export async function recoverVideos(activeRid) {
  const keys = await req('chunks', 'readonly', (s) => s.getAllKeys())
  const rids = [...new Set(keys.map((k) => k[0]))].filter((r) => r !== activeRid)
  const done = new Set((await listMedia()).map((m) => m.rid).filter(Boolean))
  let n = 0
  for (const rid of rids) {
    if (!done.has(rid)) {
      const v = await takeChunks(rid)
      if (v.blob.size) {
        await addMedia({ kind: 'video', ext: v.type.includes('webm') ? 'webm' : 'mp4', blob: v.blob, secs: v.secs, rid }, 'RECOVERED')
        n += 1
      }
    }
    await dropChunks(rid)
  }
  return n
}

export async function space() {
  if (!navigator.storage || !navigator.storage.estimate) return null
  const e = await navigator.storage.estimate()
  return { used: e.usage || 0, free: Math.max(0, (e.quota || 0) - (e.usage || 0)) }
}

export function mb(bytes) {
  return bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + ' GB' : Math.max(0.1, bytes / 1048576).toFixed(1) + ' MB'
}
