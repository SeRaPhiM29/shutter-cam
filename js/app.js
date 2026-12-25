import { getKey, keyFromText, listen, reply, watchInfo } from './link.js'
import * as store from './store.js'
import * as cam from './camera.js'
import * as view from './view.js'
import { initGallery, openGallery } from './gallery.js'

const VERSION = '1.4'
const SOFTWARE = 'Shutter page v' + VERSION
const $ = (id) => document.getElementById(id)
let KEY = getKey()
const ls = (k, d) => localStorage.getItem('shutter_' + k) || d
const save = (k, v) => localStorage.setItem('shutter_' + k, v)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const TIMERS = [0, 3, 10]
const ASPECTS = ['4:3', '16:9', '1:1']
const LOW_SPACE = 300 * 1048576
const FLASHES = ['off', 'auto', 'on']
const FLASH_NAMES = { off: 'Off', auto: 'Auto', on: 'On' }
const DARK_LUMA = 60
const FLASH_SETTLE_MS = 500
const LENS_NAMES = { ultra: '.5', wide: '1x', tele: 'Tele', front: 'Front' }
const BUTTON_NAMES = { ultra: '.5', wide: '1×', tele: 'Tele' }
const clock = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
const round2 = (x) => Math.round(x * 100) / 100
const standalone = () => navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches)

const ui = {
  mode: 'photo',
  aspect: ls('aspect', '4:3'),
  timer: Number(ls('timer', 0)),
  quality: ls('quality', 'max'),
  grid: ls('grid', 'on'),
  backLens: ls('lens', ''),
  light: ls('light', 'on'),
  flash: FLASHES.includes(ls('flash', 'off')) ? ls('flash', 'off') : 'off',
  autoStop: Number(ls('autostop', 0)),
  torch: false,
  zoom: 1,
  recTick: null,
  recMax: 0,
  spaceAt: -1,
  stopping: null,
  remote: false,
  job: null,
  last: null,
  items: 0,
  zoomQ: Promise.resolve(),
  zoomTimer: null,
  evTimer: null,
}

function relayout() {
  const f = cam.frameSize()
  view.setFrameShape(f.w, f.h)
  view.layout(f.w, f.h, ui.mode === 'photo' ? ui.aspect : null, cam.isFront())
}

function paint() {
  document.body.classList.toggle('photo', ui.mode === 'photo')
  document.body.classList.toggle('video', ui.mode === 'video')
  document.body.classList.toggle('grid', ui.grid === 'on')
  $('b-aspect').textContent = ui.aspect
  $('timer-t').textContent = ui.timer ? ui.timer + 's' : ''
  $('b-timer').classList.toggle('on', !!ui.timer)
  paintFlash()
  paintLenses()
  relayout()
}

function paintFlash() {
  const b = $('b-torch')
  const photo = ui.mode === 'photo'
  b.hidden = !photo && !cam.canTorch()
  b.dataset.f = photo ? ui.flash : ui.torch ? 'on' : 'off'
  b.classList.toggle('na', photo && !cam.canTorch())
  b.setAttribute('aria-label', photo ? 'Flash ' + FLASH_NAMES[ui.flash] : ui.torch ? 'Torch on' : 'Torch off')
}

function backLenses() {
  const order = { ultra: 0, wide: 1, tele: 2 }
  return cam.state.lenses.filter((l) => l.kind in order).sort((a, b) => order[a.kind] - order[b.kind])
}

function paintLenses() {
  const box = $('lenses')
  box.innerHTML = ''
  const list = backLenses()
  if (list.length < 2 || cam.isFront()) return
  const wrap = document.createElement('div')
  list.forEach((l) => {
    const b = document.createElement('button')
    b.className = 'r' + (l.id === cam.state.deviceId ? ' on' : '')
    b.textContent = BUTTON_NAMES[l.kind]
    b.onclick = () => switchLens(l.id)
    wrap.appendChild(b)
  })
  box.appendChild(wrap)
}

async function reopen(opts) {
  await cam.open(Object.assign({ mode: ui.mode, quality: ui.quality }, opts))
  ui.torch = false
  ui.zoom = cam.canZoom() ? cam.state.settings.zoom || cam.state.caps.zoom.min : 1
  paint()
}

function lensName() {
  if (cam.isFront()) return 'Front'
  const l = cam.lensOf(cam.state.deviceId)
  return (l && LENS_NAMES[l.kind]) || ''
}

function showZoom(text) {
  $('zoom-t').textContent = text
  $('zoom-t').classList.add('on')
  clearTimeout(ui.zoomTimer)
  ui.zoomTimer = setTimeout(() => $('zoom-t').classList.remove('on'), 1200)
}

async function switchLens(id) {
  if (cam.isRecording() || ui.job || id === cam.state.deviceId) return
  if (!cam.lensOf(id) || cam.lensOf(id).kind !== 'front') {
    ui.backLens = id
    save('lens', id)
  }
  await reopen({ deviceId: id }).catch((e) => view.toast('Camera switch failed: ' + e.message))
}

async function flip() {
  if (cam.isRecording()) return
  const front = cam.state.lenses.find((l) => l.kind === 'front')
  if (cam.isFront()) return switchLens(ui.backLens || (backLenses()[1] || backLenses()[0] || {}).id || '')
  if (front) return switchLens(front.id)
  view.toast('No front camera found')
}

async function setMode(m) {
  if (m === ui.mode) return
  if (cam.isRecording() || (ui.job && ui.job.kind === 'lapse')) throw new Error('recording')
  ui.mode = m
  await reopen({})
}

const flashOf = (m) => (m && FLASHES.includes(m.flash) ? m.flash : ui.flash)

function flashPlan(mode) {
  if (!mode || mode === 'off') return 'off'
  if (!cam.canTorch()) return 'none'
  if (mode === 'on') return 'fired'
  const l = cam.frameLuma()
  return l >= 0 && l < DARK_LUMA ? 'fired' : 'off'
}

async function withFlash(plan, fn) {
  if (plan !== 'fired') return fn()
  const prev = ui.torch
  await cam.setTorch(true)
  await sleep(FLASH_SETTLE_MS)
  try {
    return await fn()
  } finally {
    await cam.setTorch(prev)
  }
}

async function takePhoto(mode) {
  const plan = flashPlan(mode)
  const r = await withFlash(plan, () => cam.takePhoto(ui.aspect, SOFTWARE))
  view.flash()
  return Object.assign({ flash: plan }, r)
}

const wantLight = (m) => (m && m.light !== undefined && m.light !== null ? !!Number(m.light) : ui.light === 'on')

async function blinkTorch(prev) {
  await cam.setTorch(!prev)
  await sleep(200)
  await cam.setTorch(prev)
}

async function countdown(ms, light) {
  const blink = !!light && cam.canTorch() && ms >= 900
  const prev = ui.torch
  const timers = []
  let busy = Promise.resolve()
  if (blink) {
    ;[3, 2, 1].forEach((s) => {
      const at = ms - s * 1000
      if (at > -150) timers.push(setTimeout(() => (busy = busy.then(() => blinkTorch(prev))), Math.max(0, at)))
    })
  }
  try {
    return await view.countdown(ms)
  } finally {
    timers.forEach(clearTimeout)
    if (blink) {
      await busy
      await cam.setTorch(prev)
    }
  }
}

function paintRec(i) {
  if (!i) return
  $('rec-t').textContent = clock(i.secs) + (i.paused ? ' PAUSED' : '')
  document.body.classList.toggle('paused', !!i.paused)
}

function startRecording(max) {
  cam.startVideo()
  ui.recMax = max || 0
  ui.spaceAt = -1
  document.body.classList.add('recording')
  paintRec(cam.recInfo())
  clearInterval(ui.recTick)
  ui.recTick = setInterval(async () => {
    const i = cam.recInfo()
    if (!i) return
    paintRec(i)
    if (i.failed) view.toast('Storage write failed - stop and save now')
    if (ui.recMax && i.secs >= ui.recMax) return endRecording('Auto-stop after ' + clock(ui.recMax) + ' - video kept')
    if (i.secs % 15 === 0 && i.secs !== ui.spaceAt) {
      ui.spaceAt = i.secs
      const s = await store.space()
      if (s && s.free < LOW_SPACE) endRecording('Storage almost full - video stopped and kept')
    }
  }, 500)
}

function stopRecording() {
  if (ui.stopping) return ui.stopping
  clearInterval(ui.recTick)
  ui.stopping = cam.stopVideo().finally(() => {
    ui.stopping = null
    document.body.classList.remove('recording', 'paused')
    $('rec-t').textContent = '0:00'
  })
  return ui.stopping
}

async function endRecording(msg) {
  if (!cam.isRecording() || ui.stopping) return
  const remote = ui.remote
  try {
    const r = await stopRecording()
    if (remote) ui.last = { cmd: 'vstop', secs: r.secs, mb: r.mb, auto: true }
    if (msg) view.toast(msg, 3000)
  } catch (e) {
    view.toast('Video stop failed: ' + e.message)
  }
}

function togglePause() {
  if (!cam.isRecording() || ui.stopping) return null
  const i = cam.isPaused() ? cam.resumeVideo() : cam.pauseVideo()
  paintRec(i)
  return i
}

function busyErr() {
  if (view.counting()) return 'busy (countdown running)'
  if (ui.job) return 'busy (' + ui.job.kind + ' running)'
  return ''
}

function busyName() {
  if (view.counting()) return 'count'
  if (ui.job) return ui.job.kind
  if (cam.isRecording()) return cam.isPaused() ? 'paused' : 'rec'
  return ''
}

async function shoot(kind, delayMs, light, max, flash) {
  const b = busyErr()
  if (b) throw new Error(b)
  if (kind === 'photo') {
    await setMode('photo')
    if (!(await countdown(delayMs, light))) throw new Error('cancelled')
    return takePhoto(flash)
  }
  if (cam.isRecording()) throw new Error('already recording')
  await setMode('video')
  if (!(await countdown(delayMs, light))) throw new Error('cancelled')
  startRecording(max)
  return {}
}

function paintJob() {
  const j = ui.job
  document.body.classList.toggle('job', !!j)
  if (j) $('job').textContent = j.kind === 'burst' ? 'BURST ' + j.taken + '/' + j.n : 'LAPSE ' + j.taken + ' · ' + j.every + ' s'
}

function jobWait(job, ms) {
  return new Promise((ok) => {
    job.wake = ok
    job.timer = setTimeout(ok, Math.max(0, ms))
  })
}

function stopJob(kind) {
  const j = ui.job
  if (!j || (kind && j.kind !== kind)) return false
  j.stop = true
  clearTimeout(j.timer)
  if (j.wake) j.wake()
  return true
}

async function burst(m, wait) {
  const b = busyErr()
  if (b) throw new Error(b)
  const n = Math.min(20, Math.max(2, Math.round(Number(m.n)) || 3))
  const gap = Math.max(300, Math.round(Number(m.gap)) || 1000)
  await setMode('photo')
  if (!(await countdown(wait, wantLight(m)))) throw new Error('cancelled')
  const job = { kind: 'burst', n, taken: 0, stop: false }
  ui.job = job
  paintJob()
  const plan = flashPlan(flashOf(m))
  let last = null
  try {
    await withFlash(plan, async () => {
      const t0 = Date.now()
      for (let i = 0; i < n && !job.stop; i++) {
        await jobWait(job, t0 + i * gap - Date.now())
        if (job.stop) break
        last = await takePhoto('off')
        job.taken += 1
        paintJob()
      }
    })
  } finally {
    ui.job = null
    paintJob()
  }
  if (!last) throw new Error('cancelled')
  return { n: last.n, taken: job.taken, res: last.res, partial: job.taken < n, flash: plan }
}

async function lapse(m, wait) {
  const b = busyErr()
  if (b) throw new Error(b)
  if (cam.isRecording()) throw new Error('recording')
  const every = Math.max(1, Number(m.every) || 5)
  const max = Math.max(0, Math.round(Number(m.max)) || 0)
  await setMode('photo')
  if (!(await countdown(wait, wantLight(m)))) throw new Error('cancelled')
  const fmode = flashOf(m)
  const job = { kind: 'lapse', every, max, taken: 0, stop: false, byCmd: false, flash: 'off' }
  let firstOk
  let firstBad
  const first = new Promise((ok, bad) => {
    firstOk = ok
    firstBad = bad
  })
  ui.job = job
  ui.last = null
  paintJob()
  job.done = (async () => {
    const t0 = Date.now()
    let why = 'stopped'
    try {
      for (let i = 0; !job.stop; i++) {
        await jobWait(job, t0 + i * every * 1000 - Date.now())
        if (job.stop) break
        const s = await store.space()
        if (s && s.free < LOW_SPACE) {
          why = 'storage almost full'
          view.toast('Storage almost full - time-lapse stopped', 3000)
          break
        }
        const shot = await takePhoto(fmode)
        if (!job.taken) job.flash = shot.flash
        job.taken += 1
        paintJob()
        firstOk()
        if (max && job.taken >= max) break
      }
    } catch (e) {
      why = String(e.message || e)
      view.toast('Time-lapse stopped: ' + why, 3000)
    }
    firstBad(new Error(job.stop ? 'cancelled' : why))
    ui.job = null
    paintJob()
    if (!job.byCmd && job.taken) ui.last = { cmd: 'lstop', taken: job.taken, auto: true }
  })()
  await first
  return { every, max, flash: job.flash }
}

async function lstop() {
  const j = ui.job
  if (j && j.kind === 'lapse') {
    j.byCmd = true
    stopJob('lapse')
    await j.done
    return { taken: j.taken }
  }
  if (view.counting()) view.cancelCountdown()
  if (ui.last && ui.last.cmd === 'lstop') {
    const taken = ui.last.taken
    ui.last = null
    return { taken }
  }
  return { taken: 0 }
}

async function zoomStep(raw) {
  const step = Math.round(Number(raw) || 0)
  if (cam.canZoom()) {
    if (step) {
      const v = await cam.setZoom(ui.zoom * Math.pow(1.2, step))
      if (v !== null) ui.zoom = v
    }
    showZoom(ui.zoom.toFixed(1) + '×')
    return { zoom: round2(ui.zoom), lens: lensName(), how: 'zoom' }
  }
  const list = backLenses()
  if (list.length < 2 || cam.isFront()) return { zoom: 1, lens: lensName(), how: 'none' }
  if (cam.isRecording() || (ui.job && ui.job.kind === 'lapse')) throw new Error('recording')
  const b = busyErr()
  if (b) throw new Error(b)
  let at = list.findIndex((l) => l.id === cam.state.deviceId)
  if (at < 0) at = Math.max(0, list.findIndex((l) => l.kind === 'wide'))
  const to = Math.min(list.length - 1, Math.max(0, at + Math.sign(step)))
  if (list[to].id !== cam.state.deviceId) await switchLens(list[to].id)
  showZoom(BUTTON_NAMES[(cam.lensOf(cam.state.deviceId) || {}).kind] || lensName())
  return { zoom: round2(ui.zoom), lens: lensName(), how: 'lens' }
}

async function status() {
  const i = cam.recInfo()
  const s = await store.space().catch(() => null)
  const last = ui.last
  ui.last = null
  return {
    ok: true,
    ready: cam.isReady(),
    mode: ui.mode,
    rec: cam.isRecording(),
    ver: VERSION,
    busy: busyName(),
    secs: i ? i.secs : 0,
    max: i ? ui.recMax : ui.autoStop,
    lens: lensName(),
    zoom: round2(ui.zoom),
    items: ui.items,
    freeMb: s ? Math.floor(s.free / 1048576) : -1,
    taken: ui.job ? ui.job.taken : 0,
    last,
    flash: ui.flash,
    canFlash: cam.canTorch(),
  }
}

async function vstop() {
  if (!cam.isRecording() && ui.last && ui.last.cmd === 'vstop') {
    const l = ui.last
    ui.last = null
    return { secs: l.secs, mb: l.mb, auto: true }
  }
  const r = await stopRecording()
  return { secs: r.secs, mb: r.mb, auto: false }
}

const CMDS = ['photo', 'vstart', 'vstop', 'burst', 'lapse', 'lstop', 'vpause', 'vresume', 'zoom']

async function run(m) {
  const cmd = m.cmd
  if (cmd === 'ping') return status()
  if (cmd === 'cancel') return { ok: true, cancelled: view.cancelCountdown() || stopJob('burst') }
  if (!CMDS.includes(cmd)) return { ok: false, err: 'unknown command' }
  if (!cam.isReady()) return { ok: false, err: 'camera not started on phone page' }
  const wait = Math.max(0, (m.delay || 0) - (Date.now() - m.sent))
  const ok = (r) => Object.assign({ ok: true }, r)
  if (cmd === 'vstop') return ok(await vstop())
  if (cmd === 'lstop') return ok(await lstop())
  if (cmd === 'zoom') {
    const q = ui.zoomQ.then(() => zoomStep(m.step))
    ui.zoomQ = q.catch(() => {})
    return ok(await q)
  }
  if (cmd === 'vpause' || cmd === 'vresume') {
    if (!cam.isRecording()) throw new Error('not recording')
    if (cam.isPaused() !== (cmd === 'vpause')) togglePause()
    return ok({ secs: cam.recInfo().secs, paused: cam.isPaused() })
  }
  if (cmd === 'burst') return ok(await burst(m, wait))
  if (cmd === 'lapse') {
    const r = await lapse(m, wait)
    ui.remote = true
    return ok(r)
  }
  if (cmd === 'photo') return ok(await shoot('photo', wait, wantLight(m), 0, flashOf(m)))
  const max = m.max !== undefined && m.max !== null ? Math.max(0, Number(m.max) || 0) : ui.autoStop
  await shoot('video', wait, wantLight(m), max)
  ui.remote = true
  ui.last = null
  return ok({ max })
}

async function onCommand(m) {
  let result
  try {
    result = await run(m)
  } catch (e) {
    result = { ok: false, err: String(e.message || e) }
  }
  reply(KEY, m.id, Object.assign({ cmd: m.cmd }, result))
}

async function onShutter() {
  try {
    if (view.counting()) return view.cancelCountdown()
    if (ui.job) return stopJob()
    if (cam.isRecording()) return await endRecording('')
    await shoot(ui.mode, ui.timer * 1000, ui.light === 'on', ui.autoStop, ui.flash)
    if (ui.mode === 'video') ui.remote = false
  } catch (e) {
    if (e.message !== 'cancelled') view.toast(e.message)
  }
}

function pinchAndTap() {
  let pinch = null
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  const onTouch = (e) => {
    if (document.body.classList.contains('gallery') || document.body.classList.contains('settings')) return
    if (e.touches.length === 2 && cam.canZoom()) {
      if (!pinch) pinch = { d: dist(e.touches), z: ui.zoom }
      const z = pinch.z * (dist(e.touches) / pinch.d)
      cam.setZoom(z).then((v) => {
        if (v === null) return
        ui.zoom = v
        showZoom(v.toFixed(1) + '×')
      })
    }
  }
  document.addEventListener('touchstart', (e) => {
    pinch = null
    onTouch(e)
  }, { passive: true })
  document.addEventListener('touchmove', onTouch, { passive: true })
  document.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinch = null
  })
  $('frame').addEventListener('click', async (e) => {
    const f = cam.frameSize()
    const p = view.frameTap(e.clientX, e.clientY, f.w, f.h, cam.isFront())
    if (!p) return
    if (cam.canFocus()) {
      view.showFocus(p.ex, p.ey)
      cam.focusAt(p.x, p.y)
    }
    if (cam.canExposure()) {
      const r = cam.state.caps.exposureCompensation
      const ev = $('ev-r')
      ev.min = r.min
      ev.max = r.max
      ev.step = r.step || 0.1
      ev.value = cam.state.settings.exposureCompensation || 0
      $('ev').classList.add('on')
      clearTimeout(ui.evTimer)
      ui.evTimer = setTimeout(() => $('ev').classList.remove('on'), 4000)
    }
  })
  $('ev-r').oninput = (e) => {
    cam.setExposure(Number(e.target.value))
    clearTimeout(ui.evTimer)
    ui.evTimer = setTimeout(() => $('ev').classList.remove('on'), 4000)
  }
}

function seg(id, value, onPick) {
  const box = $(id)
  const mark = (v) => [...box.children].forEach((b) => b.classList.toggle('on', b.dataset.v === v))
  mark(value)
  box.onclick = (e) => {
    const v = e.target.dataset && e.target.dataset.v
    if (!v) return
    mark(v)
    onPick(v)
  }
}

async function openSettings() {
  document.body.classList.add('settings')
  const s = await store.space()
  const items = await store.listMedia()
  const used = items.reduce((a, it) => a + (it.size || it.blob.size), 0)
  $('set-space').textContent = items.length + ' items in Shutter (' + store.mb(used) + ')' + (s ? ' · ' + store.mb(s.free) + ' free for this page' : '')
  paintVersion()
}

function paintVersion() {
  const w = watchInfo()
  const sv = w.sv ? ' · phone part v' + w.sv : ''
  const wt = !w.seen ? 'watch not seen yet' : !w.ver && !w.sv ? 'watch: old app or old Zepp App phone part - force-quit and reopen the Zepp App' : !w.ver ? 'old watch app (no version)' + sv : 'watch v' + w.ver + (w.match ? '' : ' (update needed)') + sv
  $('set-ver').textContent = 'Shutter page v' + VERSION + ' · ' + wt + ' · watch key ' + (KEY || '').slice(0, 4) + '…' + (upd.ver !== null ? ' · update ready: v' + (upd.ver || '?') : '')
  $('set-home').textContent = 'Home Screen app: ' + (standalone() ? 'yes' : 'no')
}

function wire() {
  $('shutter').onclick = onShutter
  $('b-flip').onclick = flip
  $('b-pause').onclick = togglePause
  $('thumb').onclick = openGallery
  $('b-set').onclick = openSettings
  $('set-close').onclick = () => {
    document.body.classList.remove('settings')
    wakeCamera()
  }
  $('b-timer').onclick = () => {
    ui.timer = TIMERS[(TIMERS.indexOf(ui.timer) + 1) % TIMERS.length]
    save('timer', ui.timer)
    paint()
  }
  $('b-aspect').onclick = () => {
    ui.aspect = ASPECTS[(ASPECTS.indexOf(ui.aspect) + 1) % ASPECTS.length]
    save('aspect', ui.aspect)
    paint()
  }
  $('b-torch').onclick = async () => {
    if (ui.mode === 'photo') {
      ui.flash = FLASHES[(FLASHES.indexOf(ui.flash) + 1) % FLASHES.length]
      save('flash', ui.flash)
      paintFlash()
      view.toast('Flash ' + FLASH_NAMES[ui.flash] + (ui.flash !== 'off' && !cam.canTorch() ? ' · no flash on this lens' : ''), 1500)
      return
    }
    ui.torch = !ui.torch
    await cam.setTorch(ui.torch)
    paintFlash()
  }
  document.querySelectorAll('#modes button').forEach((b) => {
    b.onclick = () => setMode(b.dataset.m).catch(() => {})
  })
  seg('seg-q', ui.quality, (v) => {
    ui.quality = v
    save('quality', v)
    if (!cam.isRecording()) reopen({}).catch((e) => view.toast(e.message))
  })
  seg('seg-grid', ui.grid, (v) => {
    ui.grid = v
    save('grid', v)
    paint()
  })
  seg('seg-rot', view.rotOverride(), (v) => view.setRotOverride(v))
  seg('seg-light', ui.light, (v) => {
    ui.light = v
    save('light', v)
  })
  seg('seg-auto', String(ui.autoStop), (v) => {
    ui.autoStop = Number(v)
    save('autostop', v)
  })
  $('b-check').onclick = () => {
    const out = $('check-out')
    out.textContent = JSON.stringify(cam.report(), null, 1)
    out.classList.add('on')
  }
  paintVersion()
  store.onChange((items) => {
    ui.items = items.length
    $('badge').textContent = items.length
    const last = items.filter((it) => it.kind === 'photo').pop()
    const img = $('thumb-img')
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url)
    if (last) {
      img.dataset.url = URL.createObjectURL(last.blob)
      img.src = img.dataset.url
    } else {
      img.removeAttribute('src')
      img.dataset.url = ''
    }
  })
  window.addEventListener('resize', relayout)
  document.addEventListener('visibilitychange', async () => {
    if (!document.body.classList.contains('started')) return
    if (document.visibilityState === 'hidden') {
      stopJob()
      if (cam.isRecording()) endRecording('')
      return
    }
    keepAwake()
    if (cam.cameraEnded()) reopen({}).catch(() => {})
  })
  $('turn').onclick = async () => {
    if ((await view.askMotion()) === 'denied') view.toast('No motion access: turn off Portrait Lock for landscape', 4000)
  }
  view.turnScroll($('grid'))
  view.turnScroll(document.querySelector('#sheet .rows'))
  pinchAndTap()
  initGallery(wakeCamera)
  setInterval(() => {
    if (document.visibilityState === 'visible' && !document.body.classList.contains('gallery')) wakeCamera()
  }, 3000)
}

let waking = null
function wakeCamera() {
  if (waking || !document.body.classList.contains('started') || cam.isRecording() || ui.job || view.counting()) return waking
  waking = (async () => {
    if (!cam.cameraEnded() && !cam.cameraStuck()) return
    await cam.resume()
    await sleep(1200)
    if (cam.cameraEnded() || cam.cameraStuck()) await reopen({})
    relayout()
  })()
    .catch(() => {})
    .finally(() => {
      waking = null
    })
  return waking
}

let wake = null
async function keepAwake() {
  try {
    if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen')
  } catch (e) {}
  return wake
}

let inited = false
let starting = false
async function startCamera(auto) {
  if (starting || document.body.classList.contains('started')) return
  starting = true
  try {
    await store.openStore()
    const recovered = await store.recoverVideos(null)
    if (!inited) {
      inited = true
      cam.attach($('v'))
      $('v').addEventListener('resize', relayout)
      view.startOrientation(() => {
        relayout()
        paintLenses()
      })
    }
    await reopen({ deviceId: ui.backLens })
    await store.refresh()
    await keepAwake()
    document.body.classList.add('started')
    paint()
    listen(KEY, onCommand, VERSION, onWatch, onLink)
    if (recovered) view.toast('Recovered ' + recovered + ' unfinished video(s) - see gallery', 4000)
  } catch (e) {
    if (!auto) alert('Could not start camera: ' + (e.message || e))
  } finally {
    starting = false
  }
}

$('go').onclick = () => startCamera(false)

function onWatch(w) {
  paintVersion()
  if (!w.match) view.toast(w.ver ? 'Watch app v' + w.ver + ', page v' + VERSION + ': update the watch app' : 'Old watch app: update it to v' + VERSION, 5000)
}

function onLink(i) {
  if (i.other) view.toast('Another Shutter tab has the watch link: close other Shutter tabs', 5000)
}

function paintKey() {
  $('keymsg').textContent = KEY ? 'Linked to your watch · page v' + VERSION : 'page v' + VERSION + ' · not linked to your watch yet.'
  $('go').disabled = !KEY
  document.body.classList.toggle('nokey', !KEY)
  paintVersion()
}

$('paste-go').onclick = () => {
  const k = keyFromText($('paste-in').value)
  if (!k) {
    $('paste-msg').textContent = 'No key found. Paste the whole Shutter link (it contains #k=).'
    return
  }
  KEY = k
  history.replaceState(null, '', '#k=' + k)
  $('paste-msg').textContent = ''
  paintKey()
}

const AUTO_START = 'shutterAutoStart'
const upd = { ver: null, hiddenAt: 0, visibleAt: 0 }
const idle = () => !cam.isRecording() && !ui.job && !ui.stopping && !view.counting()

function applyUpdate() {
  if (upd.ver === null || !idle()) return false
  try {
    sessionStorage.setItem(AUTO_START, '1')
  } catch (e) {}
  location.reload()
  return true
}

async function showUpdate() {
  let v = ''
  try {
    const t = await (await fetch('sw.js', { cache: 'no-store' })).text()
    v = (t.match(/const VERSION = '([^']+)'/) || [])[1] || ''
  } catch (e) {}
  upd.ver = v
  $('upd').textContent = 'Update to page v' + (v || 'new') + ' · tap'
  document.body.classList.add('update')
  paintVersion()
  if (upd.hiddenAt && Date.now() - upd.visibleAt < 5000) applyUpdate()
}

function watchUpdates() {
  if (!('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  let had = !!sw.controller
  let reloading = false
  sw.register('sw.js', { updateViaCache: 'none' }).catch(() => {})
  sw.addEventListener('controllerchange', () => {
    if (!had) {
      had = true
      return
    }
    if (!document.body.classList.contains('started')) {
      if (reloading || starting) return
      reloading = true
      return location.reload()
    }
    showUpdate()
  })
  $('upd').onclick = applyUpdate
  const check = () => sw.getRegistration().then((r) => r && r.update()).catch(() => {})
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      upd.hiddenAt = Date.now()
      return
    }
    upd.visibleAt = Date.now()
    if (upd.hiddenAt && document.body.classList.contains('started') && applyUpdate()) return
    check()
  })
  setInterval(check, 10 * 60000)
}

wire()
paintKey()
watchUpdates()
let autoStart = false
try {
  autoStart = sessionStorage.getItem(AUTO_START) === '1'
  sessionStorage.removeItem(AUTO_START)
} catch (e) {}
if (autoStart && KEY) startCamera(true)
