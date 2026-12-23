import { addItem } from './store.js'

const $ = (id) => document.getElementById(id)
let stream = null
let recorder = null
let chunks = []
let recAt = 0
let recTimer = null
let current = null
let wake = null

export const isReady = () => !!stream
export const isRecording = () => !!recorder

export async function startCamera(deviceId) {
  if (stream) stream.getTracks().forEach((t) => t.stop())
  const video = { width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } }
  if (deviceId) video.deviceId = { exact: deviceId }
  else video.facingMode = 'environment'
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: true })
  } catch (e) {
    delete video.deviceId
    video.facingMode = 'environment'
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: true })
  }
  $('v').srcObject = stream
  await $('v').play().catch(() => {})
  const st = stream.getVideoTracks()[0].getSettings()
  $('info').textContent = (st.width || '?') + 'x' + (st.height || '?')
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
  $('cam').innerHTML = ''
  devs.forEach((d, i) => {
    const o = new Option(d.label || 'Camera ' + (i + 1), d.deviceId, false, d.deviceId === st.deviceId)
    $('cam').appendChild(o)
  })
}

export function cameraEnded() {
  const t = stream && stream.getVideoTracks()[0]
  return !t || t.readyState === 'ended'
}

export async function keepAwake() {
  try {
    if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen')
  } catch (e) {}
  return wake
}

export function countdown(ms) {
  if (current) current.cancel()
  return new Promise((ok) => {
    const end = Date.now() + ms
    let timer = null
    const finish = (go) => {
      clearInterval(timer)
      $('count').textContent = ''
      current = null
      ok(go)
    }
    current = { cancel: () => finish(false) }
    const step = () => {
      const left = end - Date.now()
      if (left <= 0) return finish(true)
      $('count').textContent = Math.ceil(left / 1000)
    }
    timer = setInterval(step, 30)
    step()
  })
}

export function cancelCountdown() {
  if (!current) return false
  current.cancel()
  return true
}

function flash() {
  const f = $('flash')
  f.style.transition = 'none'
  f.style.opacity = 1
  requestAnimationFrame(() => {
    f.style.transition = 'opacity .35s'
    f.style.opacity = 0
  })
}

export async function takePhoto() {
  const v = $('v')
  const w = v.videoWidth
  const h = v.videoHeight
  if (!w || !h) throw new Error('camera not ready')
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  cv.getContext('2d').drawImage(v, 0, 0, w, h)
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.95))
  if (!blob) throw new Error('encode failed')
  const n = await addItem('jpg', blob)
  flash()
  return { n, res: w + 'x' + h }
}

export function startVideo() {
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm']
  const mimeType = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || ''
  chunks = []
  recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 20000000 } : undefined)
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data)
  }
  recorder.start(1000)
  recAt = Date.now()
  $('rec').style.display = 'block'
  recTimer = setInterval(() => {
    const t = Math.floor((Date.now() - recAt) / 1000)
    $('rec').textContent = 'REC ' + Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0')
  }, 250)
}

export function stopVideo() {
  return new Promise((ok, bad) => {
    if (!recorder || recorder.state === 'inactive') return bad(new Error('not recording'))
    const rec = recorder
    rec.onstop = async () => {
      clearInterval(recTimer)
      $('rec').style.display = 'none'
      recorder = null
      const type = rec.mimeType || 'video/mp4'
      const blob = new Blob(chunks, { type })
      const secs = Math.round((Date.now() - recAt) / 1000)
      try {
        await addItem(type.includes('webm') ? 'webm' : 'mp4', blob)
        ok({ secs, mb: (blob.size / 1048576).toFixed(1) })
      } catch (e) {
        bad(e)
      }
    }
    rec.stop()
  })
}
