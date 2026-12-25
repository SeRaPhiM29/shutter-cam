const ASCII = 2
const SHORT = 3
const LONG = 4
const UNDEF = 7

const u16 = (a, v) => a.push((v >> 8) & 255, v & 255)
const u32 = (a, v) => a.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)
const text = (s) => [...s].map((c) => c.charCodeAt(0) & 255).concat(0)

function ifd(list, start) {
  const head = 2 + list.length * 12 + 4
  const out = []
  const data = []
  u16(out, list.length)
  for (const [tag, type, val] of list) {
    let bytes = val
    let count = val.length
    if (type === SHORT) {
      bytes = [(val >> 8) & 255, val & 255]
      count = 1
    } else if (type === LONG) {
      bytes = []
      u32(bytes, val)
      count = 1
    }
    u16(out, tag)
    u16(out, type)
    u32(out, count)
    if (bytes.length <= 4) out.push(...bytes, ...[0, 0, 0, 0].slice(bytes.length))
    else {
      u32(out, start + head + data.length)
      data.push(...bytes)
      if (data.length & 1) data.push(0)
    }
  }
  u32(out, 0)
  return out.concat(data)
}

export function stamp(d) {
  const p = (x) => String(x).padStart(2, '0')
  const tz = -d.getTimezoneOffset()
  const off = (tz < 0 ? '-' : '+') + p(Math.floor(Math.abs(tz) / 60)) + ':' + p(Math.abs(tz) % 60)
  return { when: d.getFullYear() + ':' + p(d.getMonth() + 1) + ':' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()), off }
}

export function exifSegment(d, software) {
  const { when, off } = stamp(d)
  const zero = [[0x0112, SHORT, 1], [0x0131, ASCII, text(software)], [0x0132, ASCII, text(when)], [0x8769, LONG, 0]]
  const exifAt = 8 + ifd(zero, 8).length
  zero[3][2] = exifAt
  const sub = [
    [0x9000, UNDEF, text('0231').slice(0, 4)],
    [0x9003, ASCII, text(when)],
    [0x9004, ASCII, text(when)],
    [0x9010, ASCII, text(off)],
    [0x9011, ASCII, text(off)],
    [0x9012, ASCII, text(off)],
  ]
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8].concat(ifd(zero, 8), ifd(sub, exifAt))
  const seg = [0xff, 0xe1]
  u16(seg, 2 + 6 + tiff.length)
  return new Uint8Array(seg.concat(text('Exif'), [0], tiff))
}

export async function withExif(blob, d, software) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  if (head[0] !== 0xff || head[1] !== 0xd8) return blob
  return new Blob([blob.slice(0, 2), exifSegment(d, software), blob.slice(2)], { type: 'image/jpeg' })
}
