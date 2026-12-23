import { getKey, listen, reply } from './link.js'
import { openStore, refreshCount, saveAll, clearAll, itemCount } from './store.js'
import * as cam from './camera.js'

const $ = (id) => document.getElementById(id)
const KEY = getKey()

async function run(m) {
  const cmd = m.cmd
  if (cmd === 'ping') return { ok: true, ready: cam.isReady(), shots: itemCount(), rec: cam.isRecording() }
  if (cmd === 'cancel') return { ok: true, cancelled: cam.cancelCountdown() }
  if (!cam.isReady()) return { ok: false, err: 'camera not started on phone page' }
  if (cmd === 'vstop') return Object.assign({ ok: true }, await cam.stopVideo())
  if (cmd !== 'photo' && cmd !== 'vstart') return { ok: false, err: 'unknown command' }
  if (cmd === 'vstart' && cam.isRecording()) return { ok: false, err: 'already recording' }
  const go = await cam.countdown(Math.max(0, (m.delay || 0) - (Date.now() - m.sent)))
  if (!go) return { ok: false, err: 'cancelled' }
  if (cmd === 'photo') return Object.assign({ ok: true }, await cam.takePhoto())
  cam.startVideo()
  return { ok: true }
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

$('go').onclick = async () => {
  try {
    await openStore()
    await cam.startCamera(localStorage.getItem('shutterCam') || '')
    await refreshCount()
    await cam.keepAwake()
    $('start').style.display = 'none'
    listen(KEY, onCommand)
  } catch (e) {
    alert('Could not start camera: ' + (e.message || e))
  }
}

$('cam').onchange = async () => {
  localStorage.setItem('shutterCam', $('cam').value)
  await cam.startCamera($('cam').value)
}

$('save').onclick = saveAll
$('clear').onclick = async () => {
  if (confirm('Delete all photos/videos kept in this page?')) await clearAll()
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || $('start').style.display !== 'none') return
  await cam.keepAwake()
  if (cam.cameraEnded()) cam.startCamera(localStorage.getItem('shutterCam') || '').catch(() => {})
})

if (KEY) $('keymsg').textContent = 'Linked to watch key ' + KEY.slice(0, 4) + '...'
else {
  $('keymsg').textContent = 'Missing link key. Open the full link (with #k=...) once.'
  $('go').disabled = true
}
