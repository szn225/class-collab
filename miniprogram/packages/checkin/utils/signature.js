// Coordinates are stored independently of the native canvas drawing queue.
const finite = value => typeof value === 'number' && Number.isFinite(value)
function localPoint(touch, size, viewportRect, scroll = {}) {
  if (!touch || !size || !(size.width > 0 && size.height > 0)) return null
  let x = touch.x, y = touch.y
  if (viewportRect && finite(touch.clientX) && finite(touch.clientY)) {
    x = touch.clientX - viewportRect.left
    y = touch.clientY - viewportRect.top
  } else if (viewportRect && finite(touch.pageX) && finite(touch.pageY)) {
    x = touch.pageX - (scroll.scrollLeft || 0) - viewportRect.left
    y = touch.pageY - (scroll.scrollTop || 0) - viewportRect.top
  }
  if (!finite(x) || !finite(y)) return null
  return [Math.round(Math.max(0, Math.min(1, x / size.width)) * 10000) / 10000,
    Math.round(Math.max(0, Math.min(1, y / size.height)) * 10000) / 10000]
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
