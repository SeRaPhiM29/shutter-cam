import { addMedia, putChunk, takeChunks, dropChunks } from './store.js'
import { withExif } from './exif.js'

const SIZES = {
  photo: { max: [4032, 3024], high: [1920, 1440], low: [1280, 960] },
  video: { max: [3840, 2160], high: [1920, 1080], low: [1280, 720] },
}
const BITRATE = { max: 30000000, high: 12000000, low: 5000000 }

const st = { stream: null, track: null, video: null, mode: 'photo', quality: 'max', deviceId: '', caps: {}, settings: {}, lenses: [], rec: null }

export const state = st
export const isReady = () => !!st.stream
export const isRecording = () => !!st.rec

export function attach(videoEl) {
  st.video = videoEl
}

function lensKind(label) {
  const l = (label || '').toLowerCase()
  if (l.includes('front')) return 'front'
  if (l.includes('ultra')) return 'ultra'
  if (l.includes('tele')) return 'tele'
  if (l.includes('dual') || l.includes('triple')) return 'virtual'
  return 'wide'
}

async function listLenses() {
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
  st.lenses = devs.map((d, i) => ({ id: d.deviceId, label: d.label || 'Camera ' + (i + 1), kind: lensKind(d.label) }))
  return st.lenses
}

export function lensOf(id) {
  return st.lenses.find((l) => l.id === id) || null
}

export const isFront = () => (lensOf(st.deviceId) || {}).kind === 'front' || st.settings.facingMode === 'user'

export async function open(opts = {}) {
  if (st.rec) throw new Error('recording')
  st.opening = true
  try {
    return await openNow(opts)
  } finally {
    st.opening = false
    seen.t = -1
    seen.at = performance.now()
  }
}

async function openNow(opts) {
  Object.assign(st, opts)
  if (st.stream) st.stream.getTracks().forEach((t) => t.stop())
  const [w, h] = SIZES[st.mode][st.quality]
  const video = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }
  if (st.deviceId) video.deviceId = { exact: st.deviceId }
  else video.facingMode = 'environment'
  const audio = st.mode === 'video'
  try {
    st.stream = await navigator.mediaDevices.getUserMedia({ video, audio })
  } catch (e) {
    delete video.deviceId
    video.facingMode = 'environment'
    st.stream = await navigator.mediaDevices.getUserMedia({ video, audio })
  }
  st.track = st.stream.getVideoTracks()[0]
  st.settings = st.track.getSettings ? st.track.getSettings() : {}
  st.caps = st.track.getCapabilities ? st.track.getCapabilities() : {}
  st.deviceId = st.settings.deviceId || st.deviceId
  st.video.srcObject = st.stream
  await st.video.play().catch(() => {})
  await new Promise((ok) => {
    if (st.video.videoWidth) return ok()
    st.video.onloadedmetadata = () => ok()
    setTimeout(ok, 1500)
  })
  if (!st.lenses.length || !st.lenses[0].label || st.lenses[0].label.startsWith('Camera ')) await listLenses()
  return st
}

export function cameraEnded() {
  return !st.track || st.track.readyState === 'ended'
}

const seen = { t: -1, at: 0 }
export function cameraStuck() {
  const v = st.video
  if (!v || !st.track || st.opening) return false
  if (v.paused || st.track.muted || !v.videoWidth) return true
  const now = performance.now()
  if (v.currentTime !== seen.t) {
    seen.t = v.currentTime
    seen.at = now
    return false
  }
  return now - seen.at > 2500
}

export async function resume() {
  if (st.video) await st.video.play().catch(() => {})
}

export const frameSize = () => (st.video ? { w: st.video.videoWidth, h: st.video.videoHeight } : { w: 0, h: 0 })

export function canZoom() {
  return !!(st.caps.zoom && st.caps.zoom.max > st.caps.zoom.min)
}

export async function setZoom(z) {
  if (!canZoom()) return null
  const v = Math.min(st.caps.zoom.max, Math.max(st.caps.zoom.min, z))
  await st.track.applyConstraints({ advanced: [{ zoom: v }] }).catch(() => {})
  return v
}

export const canTorch = () => !!st.caps.torch

export async function setTorch(on) {
  if (!canTorch()) return false
  await st.track.applyConstraints({ advanced: [{ torch: !!on }] }).catch(() => {})
  return true
}

let lumaCanvas = null
export function frameLuma() {
  const v = st.video
  if (!v || !v.videoWidth) return -1
  if (!lumaCanvas) {
    lumaCanvas = document.createElement('canvas')
    lumaCanvas.width = 32
    lumaCanvas.height = 24
  }
  const g = lumaCanvas.getContext('2d', { willReadFrequently: true })
  g.drawImage(v, 0, 0, 32, 24)
  const d = g.getImageData(0, 0, 32, 24).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  return sum / (d.length / 4)
}

export function canFocus() {
  return !!(st.caps.pointsOfInterest || (st.caps.focusMode && st.caps.focusMode.includes('single-shot')))
}

export async function focusAt(x, y) {
  if (!canFocus()) return false
  const c = {}
  if (st.caps.pointsOfInterest) c.pointsOfInterest = [{ x, y }]
  if (st.caps.focusMode && st.caps.focusMode.includes('single-shot')) c.focusMode = 'single-shot'
  if (st.caps.exposureMode && st.caps.exposureMode.includes('single-shot')) c.exposureMode = 'single-shot'
  try {
    await st.track.applyConstraints({ advanced: [c] })
    return true
  } catch (e) {
    return false
  }
}

export function canExposure() {
  return !!(st.caps.exposureCompensation && st.caps.exposureCompensation.max > st.caps.exposureCompensation.min)
}

export async function setExposure(ev) {
  if (!canExposure()) return null
  const r = st.caps.exposureCompensation
  const v = Math.min(r.max, Math.max(r.min, ev))
  await st.track.applyConstraints({ advanced: [{ exposureCompensation: v }] }).catch(() => {})
  return v
}

const RATIOS = { '4:3': 4 / 3, '16:9': 16 / 9, '1:1': 1 }

export function cropFor(w, h, aspect) {
  const r = RATIOS[aspect] || w / h
  const target = w >= h ? r : 1 / r
  let cw = w
  let ch = Math.round(w / target)
  if (ch > h) {
    ch = h
    cw = Math.round(h * target)
  }
  return { sx: Math.round((w - cw) / 2), sy: Math.round((h - ch) / 2), cw, ch }
}

export async function takePhoto(aspect, software) {
  const { w, h } = frameSize()
  if (!w || !h) throw new Error('camera not ready')
  const at = new Date()
  const c = cropFor(w, h, aspect)
  const cv = document.createElement('canvas')
  cv.width = c.cw
  cv.height = c.ch
  cv.getContext('2d').drawImage(st.video, c.sx, c.sy, c.cw, c.ch, 0, 0, c.cw, c.ch)
  const raw = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.95))
  if (!raw) throw new Error('photo encode failed')
  const blob = await withExif(raw, at, software || 'Shutter')
  const n = await addMedia({ kind: 'photo', ext: 'jpg', blob, w: c.cw, h: c.ch })
  return { n, res: c.cw + 'x' + c.ch }
}

export function startVideo() {
  if (st.rec) throw new Error('already recording')
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
  const mimeType = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || ''
  const opts = { videoBitsPerSecond: BITRATE[st.quality], audioBitsPerSecond: 128000 }
  if (mimeType) opts.mimeType = mimeType
  const recorder = new MediaRecorder(st.stream, opts)
  const rec = { recorder, rid: 'r' + Date.now().toString(36), i: 0, writes: Promise.resolve(), at: Date.now(), pausedMs: 0, pausedAt: 0, bytes: 0, failed: null }
  recorder.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return
    const i = rec.i++
    rec.bytes += e.data.size
    rec.writes = rec.writes.then(() => putChunk(rec.rid, i, e.data, recorder.mimeType || mimeType || 'video/mp4')).catch((err) => {
      rec.failed = err
    })
  }
  recorder.start(1000)
  st.rec = rec
  return rec
}

const recMs = (rec) => Date.now() - rec.at - rec.pausedMs - (rec.pausedAt ? Date.now() - rec.pausedAt : 0)

export const recInfo = () => (st.rec ? { secs: Math.floor(recMs(st.rec) / 1000), bytes: st.rec.bytes, failed: st.rec.failed, paused: !!st.rec.pausedAt } : null)

export const isPaused = () => !!(st.rec && st.rec.pausedAt)

export function pauseVideo() {
  const rec = st.rec
  if (!rec) throw new Error('not recording')
  if (!rec.pausedAt) {
    if (rec.recorder.state === 'recording') rec.recorder.pause()
    rec.pausedAt = Date.now()
  }
  return recInfo()
}

export function resumeVideo() {
  const rec = st.rec
  if (!rec) throw new Error('not recording')
  if (rec.pausedAt) {
    if (rec.recorder.state === 'paused') rec.recorder.resume()
    rec.pausedMs += Date.now() - rec.pausedAt
    rec.pausedAt = 0
  }
  return recInfo()
}

export function stopVideo() {
  return new Promise((ok, bad) => {
    const rec = st.rec
    if (!rec || rec.recorder.state === 'inactive') return bad(new Error('not recording'))
    const ms = recMs(rec)
    rec.recorder.onstop = async () => {
      try {
        await rec.writes
        const v = await takeChunks(rec.rid)
        const secs = Math.max(1, Math.round(ms / 1000))
        await addMedia({ kind: 'video', ext: v.type.includes('webm') ? 'webm' : 'mp4', blob: v.blob, secs, rid: rec.rid })
        await dropChunks(rec.rid)
        st.rec = null
        ok({ secs, mb: (v.blob.size / 1048576).toFixed(1) })
      } catch (e) {
        st.rec = null
        bad(e)
      }
    }
    rec.recorder.stop()
  })
}

export const activeRid = () => (st.rec ? st.rec.rid : null)

export function report() {
  const pick = (o) => JSON.parse(JSON.stringify(o || {}))
  return {
    lens: (lensOf(st.deviceId) || {}).label || '?',
    frame: frameSize(),
    settings: pick(st.settings),
    capabilities: pick(st.caps),
    lenses: st.lenses.map((l) => l.label + ' [' + l.kind + ']'),
    recorder: ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm'].filter((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)),
    share: !!navigator.canShare,
    wakeLock: 'wakeLock' in navigator,
    userAgent: navigator.userAgent,
  }
}
