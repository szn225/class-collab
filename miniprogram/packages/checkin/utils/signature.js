// Coordinates are stored independently of the native canvas drawing queue.
const finite = value => typeof value === 'number' && Number.isFinite(value)
function localPoint(touch, rect, scroll = {}) {
  if (!touch || !rect || ![rect.left, rect.top, rect.width, rect.height].every(finite)
    || rect.width <= 0 || rect.height <= 0) return null

  // The input view and selector rect use the same WebView coordinates.
  const client = finite(touch.clientX) && finite(touch.clientY)
  const page = finite(touch.pageX) && finite(touch.pageY)
  if (!client && !page) return null
  const x = (client ? touch.clientX : touch.pageX - (scroll.scrollLeft || 0)) - rect.left
  const y = (client ? touch.clientY : touch.pageY - (scroll.scrollTop || 0)) - rect.top
  return [Math.round(Math.max(0, Math.min(1, x / rect.width)) * 10000) / 10000,
    Math.round(Math.max(0, Math.min(1, y / rect.height)) * 10000) / 10000]
}
function length(strokes, size) {
  let distance = 0
  for (const stroke of strokes || []) {
    for (let i = 0; i < stroke.length; i++) {
      const p = stroke[i]
      if (!Array.isArray(p) || p.length !== 2 || !p.every(n => finite(n) && n >= 0 && n <= 1)) return 0
      if (i) distance += Math.hypot((p[0] - stroke[i - 1][0]) * size.width, (p[1] - stroke[i - 1][1]) * size.height)
    }
  }
  return distance
}
function compact(strokes) {
  return strokes.map(stroke => stroke.filter((_, i) => i === 0 || i === stroke.length - 1 || i % 2 === 0))
}
module.exports = {localPoint, length, compact}
