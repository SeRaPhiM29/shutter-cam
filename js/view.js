const $ = (id) => document.getElementById(id)
const RATIOS = { '4:3': 4 / 3, '16:9': 16 / 9, '1:1': 1 }

const v = { rot: 0, sensed: 0, sign: 0, override: localStorage.getItem('shutterRot') || 'auto', last: null, onRotate: null, countTimer: null, focusTimer: null }

export function askMotion() {
  try {
    if (window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function') {
      return DeviceMotionEvent.requestPermission().catch(() => 'denied')
    }
  } catch (e) {}
  return Promise.resolve('granted')
}

function sensedFrom(x, y) {
  if (!v.sign) {
    if (Math.abs(y) > 7 && Math.abs(x) < 3) v.sign = y < 0 ? 1 : -1
    else return null
  }
  const dx = x * v.sign
  const dy = y * v.sign
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return null
  if (Math.abs(dx) > Math.abs(dy) * 1.4) return dx < 0 ? 90 : -90
  if (Math.abs(dy) > Math.abs(dx) * 1.4) return dy < 0 ? 0 : 180
  return null
}

function apply() {
  const portraitUi = window.innerHeight >= window.innerWidth
  let r = portraitUi ? v.sensed : 0
  if (v.override === 'off') r = 0
  if (v.override === 'flip') r = r + 180
  if (r > 180) r -= 360
  if (r === v.rot && v.last !== null) return
  v.rot = r
  v.last = r
  document.documentElement.style.setProperty('--rot', r + 'deg')
  if (v.onRotate) v.onRotate(r)
}

export function startOrientation(onRotate) {
  v.onRotate = onRotate
  window.addEventListener('devicemotion', (e) => {
    const g = e.accelerationIncludingGravity
    if (!g || g.x === null) return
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
export const rotOverride = () => v.override

export function setRotOverride(mode) {
  v.override = mode
  localStorage.setItem('shutterRot', mode)
  v.last = null
  apply()
}

export function layout(frameW, frameH, aspect, mirror) {
  const stage = $('stage').getBoundingClientRect()
  if (!frameW || !frameH || !stage.width) return
  let a = frameW / frameH
  if (aspect && RATIOS[aspect]) a = frameW >= frameH ? RATIOS[aspect] : 1 / RATIOS[aspect]
  const side = v.rot === 90 || v.rot === -90
  const shown = side ? 1 / a : a
  let w = stage.width
  let h = w / shown
  if (h > stage.height) {
    h = stage.height
    w = h * shown
  }
  const f = $('frame')
  f.style.width = (side ? h : w) + 'px'
  f.style.height = (side ? w : h) + 'px'
  f.style.left = stage.left + stage.width / 2 + 'px'
  f.style.top = stage.top + stage.height / 2 + 'px'
  f.style.transform = 'translate(-50%,-50%) rotate(' + v.rot + 'deg)'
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
