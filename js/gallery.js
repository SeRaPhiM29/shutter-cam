import { listMedia, deleteMedia, space, mb } from './store.js'
import { localDx } from './view.js'

const $ = (id) => document.getElementById(id)
const g = { items: [], picked: new Set(), urls: [], selecting: false, at: -1, vurl: null, touchX: null }

function clock(secs) {
  return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0')
}

function release() {
  g.urls.forEach((u) => URL.revokeObjectURL(u))
  g.urls = []
}

function url(blob) {
  const u = URL.createObjectURL(blob)
  g.urls.push(u)
  return u
}

async function render() {
  release()
  g.items = (await listMedia()).reverse()
  const grid = $('grid')
  grid.innerHTML = ''
  g.items.forEach((it) => {
    const tile = document.createElement('button')
    tile.className = 'tile' + (g.picked.has(it.name) ? ' picked' : '')
    if (it.kind === 'photo') {
      const img = document.createElement('img')
      img.src = url(it.blob)
      img.loading = 'lazy'
      tile.appendChild(img)
    } else {
      tile.classList.add('vid')
      tile.innerHTML = '<span class="play"></span><span class="dur">' + clock(it.secs || 0) + '</span>'
    }
    const size = document.createElement('span')
    size.className = 'size'
    size.textContent = mb(it.size || it.blob.size)
    tile.appendChild(size)
    tile.onclick = () => (g.selecting ? toggle(it.name) : openViewer(g.items.indexOf(it)))
    grid.appendChild(tile)
  })
  const total = g.items.reduce((s, it) => s + (it.size || it.blob.size), 0)
  const free = await space()
  $('gal-info').textContent = g.items.length + ' item' + (g.items.length === 1 ? '' : 's') + ' · ' + mb(total) + (free ? ' · ' + mb(free.free) + ' free' : '')
  $('empty').style.display = g.items.length ? 'none' : 'block'
  bar()
}

function bar() {
  const n = g.picked.size
  $('gal-save').textContent = n ? 'Save ' + n : 'Save'
  $('gal-save').disabled = !n
  $('gal-del').disabled = !n
  $('gal-all').textContent = n && n === g.items.length ? 'None' : 'All'
}

function toggle(name) {
  if (g.picked.has(name)) g.picked.delete(name)
  else g.picked.add(name)
  const i = g.items.findIndex((it) => it.name === name)
  const tile = $('grid').children[i]
  if (tile) tile.classList.toggle('picked', g.picked.has(name))
  bar()
}

async function share(sel) {
  const files = sel.map((it) => new File([it.blob], it.name, { type: it.blob.type }))
  if (!files.length) return false
  if (!(navigator.canShare && navigator.canShare({ files }))) {
    alert(files.length > 1 ? 'Too many or too large for one save. Pick fewer items and try again.' : 'This browser cannot save this file.')
    return false
  }
  try {
    await navigator.share({ files })
  } catch (e) {
    return false
  }
  if (!confirm('Saved to Photos? Remove ' + (files.length > 1 ? 'these ' + files.length : 'it') + ' from Shutter to free space?')) return false
  await deleteMedia(sel.map((it) => it.name))
  return true
}

async function save() {
  if (await share(g.items.filter((it) => g.picked.has(it.name)))) {
    g.picked.clear()
    await render()
  }
}

async function remove() {
  const names = [...g.picked]
  if (!names.length || !confirm('Delete ' + names.length + ' item(s)? Unsaved items are lost.')) return
  await deleteMedia(names)
  g.picked.clear()
  await render()
}

function setSelecting(on) {
  g.selecting = on
  if (!on) g.picked.clear()
  document.body.classList.toggle('selecting', on)
  $('gal-sel').textContent = on ? 'Cancel' : 'Select'
  ;[...$('grid').children].forEach((t) => t.classList.remove('picked'))
  bar()
}

function showItem() {
  const it = g.items[g.at]
  const box = $('vw-box')
  box.innerHTML = ''
  if (g.vurl) URL.revokeObjectURL(g.vurl)
  g.vurl = null
  if (!it) return closeViewer()
  g.vurl = URL.createObjectURL(it.blob)
  let el
  if (it.kind === 'photo') {
    el = document.createElement('img')
    el.alt = it.name
  } else {
    el = document.createElement('video')
    el.controls = true
    el.playsInline = true
    el.setAttribute('playsinline', '')
    el.preload = 'metadata'
  }
  el.src = g.vurl
  box.appendChild(el)
  $('vw-info').textContent = g.at + 1 + ' / ' + g.items.length + ' · ' + mb(it.size || it.blob.size) + (it.kind === 'video' ? ' · ' + clock(it.secs || 0) : '')
  $('vw-prev').hidden = g.at <= 0
  $('vw-next').hidden = g.at >= g.items.length - 1
}

export function openViewer(i) {
  g.at = i
  document.body.classList.add('viewing')
  showItem()
}

export function closeViewer() {
  document.body.classList.remove('viewing')
  $('vw-box').innerHTML = ''
  if (g.vurl) URL.revokeObjectURL(g.vurl)
  g.vurl = null
  g.at = -1
}

function step(d) {
  const to = g.at + d
  if (to < 0 || to >= g.items.length) return
  g.at = to
  showItem()
}

async function afterRemove() {
  const at = g.at
  await render()
  if (!g.items.length) return closeViewer()
  g.at = Math.min(at, g.items.length - 1)
  showItem()
}

async function viewerSave() {
  const it = g.items[g.at]
  if (it && (await share([it]))) await afterRemove()
}

async function viewerDelete() {
  const it = g.items[g.at]
  if (!it || !confirm('Delete this ' + (it.kind === 'photo' ? 'photo' : 'video') + '? Unsaved items are lost.')) return
  await deleteMedia([it.name])
  await afterRemove()
}

export async function openGallery() {
  setSelecting(false)
  document.body.classList.add('gallery')
  await render()
}

let onClosed = null

export function closeGallery() {
  try {
    closeViewer()
    setSelecting(false)
    release()
    $('grid').innerHTML = ''
  } finally {
    document.body.classList.remove('gallery')
    if (onClosed) onClosed()
  }
}

export function initGallery(afterClose) {
  onClosed = afterClose || null
  $('gal-close').onclick = closeGallery
  $('gal-sel').onclick = () => setSelecting(!g.selecting)
  $('gal-save').onclick = save
  $('gal-del').onclick = remove
  $('vw-close').onclick = closeViewer
  $('vw-prev').onclick = () => step(-1)
  $('vw-next').onclick = () => step(1)
  $('vw-save').onclick = viewerSave
  $('vw-del').onclick = viewerDelete
  const box = $('vw-box')
  box.addEventListener('touchstart', (e) => {
    g.touchX = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null
  }, { passive: true })
  box.addEventListener('touchend', (e) => {
    if (g.touchX === null || !e.changedTouches.length) return
    const t = e.changedTouches[0]
    const dx = localDx(t.clientX - g.touchX[0], t.clientY - g.touchX[1])
    g.touchX = null
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1)
  }, { passive: true })
  $('gal-all').onclick = () => {
    if (g.picked.size === g.items.length) g.picked.clear()
    else g.items.forEach((it) => g.picked.add(it.name))
    render()
  }
}
