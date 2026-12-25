const $ = (id) => document.getElementById(id)
const RATIOS = { '4:3': 4 / 3, '16:9': 16 / 9, '1:1': 1 }

const needsAsk = () => !!(window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function')
const v = { rot: 0, land: false, sensed: 0, sign: needsAsk() ? 1 : -1, cal: false, motion: false, denied: false, frameLand: false, override: localStorage.getItem('shutterRot') || 'auto', last: null, onRotate: null, countTimer: null, focusTimer: null }

export async function askMotion() {
  if (!needsAsk()) return 'granted'
  let r = 'denied'
  try {
    r = await DeviceMotionEvent.requestPermission()
  } catch (e) {}
  if (r !== 'granted') {
    v.denied = true
    apply()
    return 'denied'
  }
  setTimeout(() => {
    if (v.motion) return
    v.denied = true
    apply()
  }, 2500)
  return 'granted'
}

export function setFrameShape(w, h) {
  const land = !!(w && h && w > h)
  if (land === v.frameLand) return
  v.frameLand = land
  apply()
}

function sensedFrom(x, y) {
  if (!v.cal && Math.abs(y) > 7 && Math.abs(x) < 3) {
    v.sign = y < 0 ? 1 : -1
    v.cal = true
  }
  const dx = x * v.sign
  const dy = y * v.sign
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return null
  if (Math.abs(dx) > Math.abs(dy) * 1.4) return dx < 0 ? 90 : -90
  if (Math.abs(dy) > Math.abs(dx) * 1.4) return dy < 0 ? 0 : 180
  return null
}

function apply() {
  const root = document.documentElement
  root.style.setProperty('--vw', window.innerWidth + 'px')
  root.style.setProperty('--vh', window.innerHeight + 'px')
  const landUi = window.innerWidth > window.innerHeight
  const can = !landUi && v.frameLand && v.override !== 'off'
  const r = can && (v.sensed === 90 || v.sensed === -90) ? (v.override === 'flip' ? -v.sensed : v.sensed) : 0
  const land = landUi || r !== 0
  document.body.classList.toggle('need-motion', can && !v.motion && !v.denied && needsAsk())
  if (r === v.rot && land === v.land && v.last !== null) return
  if (v.last !== null && r !== v.rot) fade(root)
  v.rot = r
  v.land = land
  v.last = r
  root.classList.toggle('turn-l', r === 90)
  root.classList.toggle('turn-r', r === -90)
  document.body.classList.toggle('land', land)
  if (v.onRotate) v.onRotate(r)
}

function fade(root) {
  root.classList.add('turning')
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('turning')))
}

export function turnScroll(el) {
  let y = null
  const localY = (t) => (v.rot === 90 ? -t.clientX : t.clientX)
  el.addEventListener('touchstart', (e) => {
    y = v.rot && e.touches.length === 1 ? localY(e.touches[0]) : null
  }, { passive: true })
  el.addEventListener('touchmove', (e) => {
    if (y === null || e.touches.length !== 1) return
    const n = localY(e.touches[0])
    el.scrollTop -= n - y
    y = n
  }, { passive: true })
}

export function startOrientation(onRotate) {
  v.onRotate = onRotate
  window.addEventListener('devicemotion', (e) => {
    const g = e.accelerationIncludingGravity
    if (!g || g.x === null) return
    if (!v.motion) {
      v.motion = true
      apply()
    }
    const s = sensedFrom(g.x, g.y)
    if (s !== null && s !== v.sensed) {
      v.sensed = s
      apply()
    }
  })
  window.addEventListener('resize', apply)
  apply()
}

export const rotation = () => v.rot
export const localDx = (dx, dy) => (v.rot === 90 ? dy : v.rot === -90 ? -dy : dx)
export const rotOverride = () => v.override

export function setRotOverride(mode) {
  v.override = mode
  localStorage.setItem('shutterRot', mode)
  v.last = null
  apply()
}

export function layout(frameW, frameH, aspect, mirror) {
  const stage = $('stage')
  const sw = stage.clientWidth
  const sh = stage.clientHeight
  if (!frameW || !frameH || !sw) return
  let a = frameW / frameH
  if (aspect && RATIOS[aspect]) a = frameW >= frameH ? RATIOS[aspect] : 1 / RATIOS[aspect]
  let w = sw
  let h = w / a
  if (h > sh) {
    h = sh
    w = h * a
  }
  const f = $('frame')
  f.style.width = w + 'px'
  f.style.height = h + 'px'
  $('v').style.transform = mirror ? 'scaleX(-1)' : 'none'
}

export function frameTap(clientX, clientY, frameW, frameH, mirror) {
  const f = $('frame')
  const box = f.getBoundingClientRect()
  const cx = box.left + box.width / 2
  const cy = box.top + box.height / 2
  const ew = f.offsetWidth
  const eh = f.offsetHeight
  const t = (-v.rot * Math.PI) / 180
  const dx = clientX - cx
  const dy = clientY - cy
  const lx = dx * Math.cos(t) - dy * Math.sin(t)
  const ly = dx * Math.sin(t) + dy * Math.cos(t)
  if (Math.abs(lx) > ew / 2 || Math.abs(ly) > eh / 2) return null
  const scale = Math.max(ew / frameW, eh / frameH)
  let x = lx / scale / frameW + 0.5
  const y = ly / scale / frameH + 0.5
  if (mirror) x = 1 - x
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), ex: lx + ew / 2, ey: ly + eh / 2 }
}

export function showFocus(ex, ey) {
  const b = $('focus')
  b.style.left = ex + 'px'
  b.style.top = ey + 'px'
  b.classList.remove('on')
  void b.offsetWidth
  b.classList.add('on')
  clearTimeout(v.focusTimer)
  v.focusTimer = setTimeout(() => b.classList.remove('on'), 1200)
}

export function countdown(ms) {
  return new Promise((ok) => {
    clearInterval(v.countTimer)
    const end = Date.now() + ms
    const el = $('count')
    const finish = (go) => {
      clearInterval(v.countTimer)
      v.countTimer = null
      v.cancelCount = null
      el.textContent = ''
      document.body.classList.remove('counting')
      ok(go)
    }
    v.cancelCount = () => finish(false)
    document.body.classList.add('counting')
    const step = () => {
      const left = end - Date.now()
      if (left <= 0) return finish(true)
      el.textContent = Math.ceil(left / 1000)
    }
    v.countTimer = setInterval(step, 30)
    step()
  })
}

export function cancelCountdown() {
  if (!v.cancelCount) return false
  v.cancelCount()
  return true
}

export const counting = () => !!v.cancelCount

export function flash() {
  const f = $('flash')
  f.classList.remove('on')
  void f.offsetWidth
  f.classList.add('on')
}

export function toast(text, ms = 2200) {
  const t = $('toast')
  t.textContent = text
  t.classList.add('on')
  clearTimeout(v.toastTimer)
  v.toastTimer = setTimeout(() => t.classList.remove('on'), ms)
}
