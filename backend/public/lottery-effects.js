export const revealStartMs = 2650
export const revealStepMs = 1390
export const revealTailMs = 1320
export const revealCount = winners => winners.length > 6 ? 1 : winners.length

const TAU = Math.PI * 2
const GOLD = [255, 211, 122]
const WHITE = [242, 250, 255]
const THEMES = {
  galaxy: { base: '#050d19', colors: [[81,174,235],[116,212,239],[96,122,209]], ink: '#e0f4ff' },
  purple: { base: '#150b20', colors: [[196,109,229],[152,125,255],[235,123,182]], ink: '#f6e5ff' }
}
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const mix = (from, to, amount) => from + (to - from) * amount
const smooth = value => { const x = clamp(value); return x * x * (3 - 2 * x) }
const easeOut = value => 1 - (1 - clamp(value)) ** 3
const color = ([r, g, b], alpha) => 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')'
function randomSource(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function texture(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}
function glow(rgb, size = 160) {
  const canvas = texture(size, size)
  const ctx = canvas.getContext('2d')
  const middle = size / 2
  const gradient = ctx.createRadialGradient(middle, middle, 0, middle, middle, middle)
  gradient.addColorStop(0, color(rgb, 1))
  gradient.addColorStop(.15, color(rgb, .66))
  gradient.addColorStop(.35, color(rgb, .22))
  gradient.addColorStop(.65, color(rgb, .05))
  gradient.addColorStop(1, color(rgb, 0))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  return canvas
}
function point(ctx, sprite, x, y, width, height, opacity) {
  if (opacity <= 0 || width <= 0 || height <= 0) return
  ctx.globalAlpha = clamp(opacity)
  ctx.drawImage(sprite, x - width / 2, y - height / 2, width, height)
}
function ellipse(r, angle, depth, tilt) {
  const x = Math.cos(angle) * r
  const y = Math.sin(angle) * r * depth
  return [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)]
}
function orbitalDust(sprites) {
  const size = 1280
  const layer = texture(size, size)
  const ctx = layer.getContext('2d')
  const random = randomSource(24571)
  ctx.globalCompositeOperation = 'lighter'
  for (let index = 0; index < 5900; index++) {
    const cloud = index < 950
    const radius = Math.pow(random(), .98) * .485 + .012
    const bend = (index % 3) * TAU / 3 + Math.log(radius + .05) * 2.05
    const angle = bend + (random() + random() - 1) * (cloud ? .92 : .7 + radius * 1.3)
    const x = size * (.5 + Math.cos(angle) * radius)
    const y = size * (.5 + Math.sin(angle) * radius + (random() - .5) * .032)
    const diameter = cloud ? (28 + random() * 150) * (1.08 - radius) : .9 + random() ** 2 * 6.3
    point(ctx, sprites[(index % 17 === 0 ? 2 : index % 3)], x, y, diameter, diameter,
      cloud ? .026 * (1.28 - radius) : (.23 + random() * .61) * (1 - .58 * radius))
  }
  return layer
}
function makeSky() {
  const palettes = Object.fromEntries(Object.entries(THEMES).map(([key, theme]) => [key, theme.colors.map(value => glow(value))]))
  const random = randomSource(37467)
  return {
    palettes, galaxy: orbitalDust(palettes.galaxy), white: glow(WHITE), gold: glow(GOLD),
    field: Array.from({ length: 260 }, () => ({
      x: random(), y: random(), size: 1 + random() ** 2 * 5, pulse: random() * TAU, layer: random(),
      opacity: .13 + random() * .52
    })),
    sparks: Array.from({ length: 118 }, () => ({
      angle: random() * TAU, distance: .28 + random() ** .55, delay: random() * .21,
      size: 1.3 + random() * 4.8, lift: -.18 + random() * .36, white: random() < .38
    }))
  }
}

function label(ctx, name, x, y, maxWidth, fontSize, fill, opacity) {
  ctx.globalAlpha = opacity
  ctx.fillStyle = fill
  ctx.font = '600 ' + fontSize + 'px "PingFang SC","Microsoft YaHei",sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.strokeStyle = '#070b17'
  ctx.lineWidth = fontSize > 12 ? 3 : 2
  ctx.lineJoin = 'round'
  ctx.strokeText(name, x, y, maxWidth)
  ctx.fillText(name, x, y, maxWidth)
}
function starGeometry(count, width, height) {
  const center = { x: width * .5, y: height * .61 }
  const left = width * .059
  const right = width - left
  const top = height * .305
  const bottom = height * .9
  const fieldWidth = width - left * 2
  const fieldHeight = bottom - top
  const slots = []
  const sparse = count <= (width >= 830 ? 33 : 14)
  if (sparse) {
    const bandCount = count <= 5 ? 1 : count <= 13 ? 2 : 3
    const lanes = [[], [], []]
    for (let index = 0; index < count; index++) lanes[index % bandCount].push(index)
    const radius = Math.min(fieldWidth * .485, fieldHeight * 1.65)
    const maxNameWidth = clamp(fieldWidth / Math.max(5, Math.ceil(count / bandCount)) * .9, 60, 155)
    const fontSize = width < 650 ? 12 : 16
    for (let band = 0; band < bandCount; band++) {
      const indices = lanes[band]
      for (let index = 0; index < indices.length; index++) {
        const angle = (band % 2 ? -.34 : .33) + index * TAU / indices.length + band * 1.15
        const [x, y] = ellipse(radius * (bandCount === 1 ? .72 : .39 + band * .28), angle, .55, -.15)
        slots[indices[index]] = { x: center.x + x, y: center.y + y, angle, fontSize, maxNameWidth }
      }
    }
    // Protect the title and separate nearby labels in sparse constellations.
    for (let pass = 0; pass < 12; pass++) {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]
        for (let j = i + 1; j < slots.length; j++) {
          const next = slots[j]
          const dx = next.x - slot.x, dy = next.y - slot.y
          const dxSafe = Math.min(maxNameWidth * .72, 100), dySafe = fontSize + 21
          if (Math.abs(dx) >= dxSafe || Math.abs(dy) >= dySafe) continue
          if ((dxSafe - Math.abs(dx)) / dxSafe <= (dySafe - Math.abs(dy)) / dySafe) {
            const shift = Math.sign(dx || 1) * (dxSafe - Math.abs(dx)) * .34
            slot.x -= shift
            next.x += shift
          } else {
            const shift = Math.sign(dy || 1) * (dySafe - Math.abs(dy)) * .34
            slot.y -= shift
            next.y += shift
          }
        }
        slot.x = clamp(slot.x, left + maxNameWidth * .22, right - maxNameWidth * .22)
        slot.y = clamp(slot.y, top, bottom)
      }
    }
  } else {
    const columnCount = Math.max(1, Math.ceil(Math.sqrt(count * fieldWidth / fieldHeight / 2.55)))
    const rowCount = Math.ceil(count / columnCount)
    const dx = fieldWidth / columnCount
    const dy = fieldHeight / rowCount
    for (let index = 0; index < count; index++) {
      const row = Math.floor(index / columnCount)
      const column = index % columnCount
      const rowSize = Math.min(columnCount, count - row * columnCount)
      slots.push({
        x: center.x + (column - (rowSize - 1) / 2) * dx + Math.sin(row * 2.31) * dx * .15,
        y: top + (row + .36) * dy + Math.sin(column * 1.73 + row) * dy * .09,
        angle: index * 2.39996, fontSize: clamp(Math.round(Math.min(dx / 3.5, dy * .46)), 7, 15), maxNameWidth: dx * .91
      })
    }
  }
  return { slots, center }
}

function drawSky(ctx, sky, themeKey, width, height, time, energy, background) {
  const theme = THEMES[themeKey]
  const sprites = sky.palettes[themeKey]
  const cx = width * .5, cy = height * .61
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = background || theme.base
  ctx.fillRect(0, 0, width, height)
  ctx.globalCompositeOperation = 'lighter'
  for (const star of sky.field) {
    const x = (star.x * width + Math.sin(time * .044 + star.pulse) * 16 * star.layer + width) % width
    const y = (star.y * height + Math.cos(time * .035 + star.pulse) * 9 * star.layer + height) % height
    const twinkle = .58 + Math.sin(time * (.6 + star.layer) + star.pulse) * .36
    point(ctx, star.layer > .81 ? sky.white : sprites[1], x, y, star.size, star.size, twinkle * star.opacity)
  }

  if (themeKey === 'galaxy') {
    const diameter = Math.min(width * 1.66, height * 2.62)
    point(ctx, sprites[0], cx, cy, width * 1.24, height * 1.04, .15 + energy * .04)
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-.22)
    ctx.scale(1, .47)
    ctx.rotate(time * .036)
    point(ctx, sky.galaxy, 0, 0, diameter, diameter, .94)
    ctx.restore()
    point(ctx, sprites[1], cx, cy, diameter * .28, height * .38, .16 + energy * .08)
    drawOrbits(ctx, cx, cy, Math.min(width * .52, height * 1.04), time, theme.colors[1], -.22)
  } else {
    point(ctx, sprites[2], cx, cy, width * .93, height * 1.56, .21 + energy * .08)
    point(ctx, sprites[1], width * .2, height * .8, width * .8, height * 1.2, .14)
    drawCurtains(ctx, width, height, time, theme.colors, energy)
    drawOrbits(ctx, cx, cy, Math.min(width * .47, height * .94), -time, theme.colors[0], .06)
  }

  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  const shade = ctx.createLinearGradient(0, 0, 0, height)
  shade.addColorStop(0, '#050811ca')
  shade.addColorStop(.30, '#05081113')
  shade.addColorStop(.76, '#05081100')
  shade.addColorStop(1, '#05081191')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, width, height)
}
function drawOrbits(ctx, x, y, radius, time, ink, tilt) {
  for (let i = 0; i < 4; i++) {
    const r = radius * (.40 + i * .20)
    ctx.globalAlpha = 1
    ctx.strokeStyle = color(ink, i % 2 ? .105 : .15)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * .44, tilt, 0, TAU)
    ctx.stroke()
    const angle = i * 1.75 + time * (.10 + i * .027)
    ctx.strokeStyle = color(ink, .57)
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * .44, tilt, angle - .17, angle + .10)
    ctx.stroke()
  }
}
function drawCurtains(ctx, width, height, time, colors, energy) {
  for (let ribbon = 0; ribbon < 6; ribbon++) {
    const tilt = (ribbon - 2.5) * 11
    const phase = ribbon * .61 + time * (ribbon % 2 ? .72 : -.43)
    const radius = height * (.12 + ribbon * .025)
    const light = ctx.createLinearGradient(width * .06, 0, width * .95, 0)
    light.addColorStop(0, color(colors[(ribbon + 1) % 3], 0))
    light.addColorStop(.26, color(colors[ribbon % 3], .32))
    light.addColorStop(.66, color(colors[(ribbon + 1) % 3], .59))
    light.addColorStop(1, color(colors[ribbon % 3], 0))
    const wave = fraction => height * (.61 + .095 * Math.sin(fraction * TAU + phase / 2)) - tilt +
      Math.sin(fraction * TAU * 1.45 + phase) * radius * .52
    ctx.beginPath()
    ctx.moveTo(-12, wave(0))
    for (let step = 1; step <= 72; step++) {
      const fraction = step / 72
      ctx.lineTo(mix(-12, width + 12, fraction), wave(fraction))
    }
    ctx.lineJoin = 'round'
    ctx.strokeStyle = light
    ctx.globalAlpha = .07 + energy * .02
    ctx.lineWidth = height * (.15 - ribbon * .013)
    ctx.stroke()
    ctx.globalAlpha = .15 + energy * .034
    ctx.lineWidth = Math.max(5, height * .021)
    ctx.stroke()
    ctx.globalAlpha = .32
    ctx.lineWidth = 1
    ctx.stroke()
  }
}

function trace(ctx, path, start, end, rgb, opacity, width) {
  const a = path(start), b = path(end)
  const gradient = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
  gradient.addColorStop(0, color(rgb, 0))
  gradient.addColorStop(.56, color(rgb, opacity * .4))
  gradient.addColorStop(1, color(rgb, opacity))
  ctx.globalAlpha = 1
  ctx.strokeStyle = gradient
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  for (let index = 1; index <= 32; index++) {
    const point = path(mix(start, end, index / 32))
    ctx.lineTo(point.x, point.y)
  }
  ctx.stroke()
}
function drawSweep(ctx, sky, themeKey, width, height, age) {
  const progress = clamp((age - 280) / 1630)
  if (progress === 0 || progress === 1) return null
  const ease = smooth(progress)
  const fade = Math.sin(progress * Math.PI)
  const sprite = sky.palettes[themeKey][1]
  const rgb = THEMES[themeKey].colors[1]
  if (themeKey === 'purple') {
    const target = { x: width * .5, y: height * .58 }
    const maximum = Math.hypot(width * .51, height * .5)
    const radius = mix(maximum, 12, ease)
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = 1
      ctx.strokeStyle = color(THEMES.purple.colors[i], fade * (.72 - i * .20))
      ctx.lineWidth = 2 - i * .4
      ctx.beginPath()
      ctx.ellipse(target.x, target.y, radius + i * 16, (radius + i * 16) * .58, -.05, 0, TAU)
      ctx.stroke()
    }
    point(ctx, sprite, target.x, target.y, radius * 2.38, radius * 1.4, fade * .21)
    return position => clamp(1 - Math.abs(Math.hypot(position.x - target.x, (position.y - target.y) / .58) - radius) / 80) * fade
  }
  const x = mix(-width * .08, width * 1.13, ease)
  const sweep = step => ({ x: x + (step - .49) * width * .55, y: height * (.64 + .43 * Math.cos(step * Math.PI)) })
  point(ctx, sprite, x, height * .58, width * .26, height * 1.12, fade * .43)
  trace(ctx, sweep, 0, 1, rgb, fade, 2.6)
  trace(ctx, sweep, .12, .94, rgb, fade * .24, 11)
  return position => clamp(1 - Math.abs(position.x - x) / (width * .13)) * fade
}
function drawTransfer(ctx, sky, source, destination, fraction, themeKey, width, height) {
  const curve = (t) => {
    const pull = Math.sin(t * Math.PI)
    const rise = Math.min(height * .22, 42 + Math.abs(source.x - destination.x) * .25)
    return {
      x: mix(source.x, destination.x, t) + pull * (themeKey === 'purple' ? width * .16 : 0),
      y: mix(source.y, destination.y, t) - pull * rise
    }
  }
  const end = smooth(fraction)
  trace(ctx, curve, 0, end, GOLD, .34, 12)
  trace(ctx, curve, Math.max(0, end - .73), end, GOLD, .97, 2)
  trace(ctx, curve, Math.max(0, end - .21), end, WHITE, .85, 1.1)
  const head = curve(end)
  point(ctx, sky.gold, head.x, head.y, 128, 52, .87)
  point(ctx, sky.white, head.x, head.y, 26, 26, .98)
  point(ctx, sky.gold, source.x, source.y - 5, 42, 42, .56)
}
function drawBurst(ctx, sky, x, y, age, scale, themeKey, intensity = 1) {
  if (age < 0 || age >= 1.9) return
  const fade = Math.exp(-age * 2.75) * intensity
  const ring = scale * (.09 + easeOut(age / 1.3) * .49)
  point(ctx, sky.gold, x, y, scale * .81, scale * .46, fade * .51)
  point(ctx, sky.white, x, y, scale * 1.23, scale * .034, fade * .75)
  const tilt = themeKey === 'purple' ? .06 : -.23
  for (let index = 0; index < 3; index++) {
    ctx.globalAlpha = 1
    ctx.strokeStyle = color(index === 1 ? WHITE : GOLD, fade * (.77 - index * .18))
    ctx.lineWidth = 1.6 - index * .31
    ctx.beginPath()
    const radius = ring + index * scale * .061
    ctx.ellipse(x, y, radius, radius * .47, tilt, 0, TAU)
    ctx.stroke()
  }
  for (const spark of sky.sparks) {
    const progress = Math.max(0, age - spark.delay)
    const travel = easeOut(progress / 1.45) * spark.distance * scale * .79
    const [dx, dy] = ellipse(travel,spark.angle,.55,tilt)
    const px = x + dx, py = y + dy + progress ** 2 * spark.lift * 110
    const visible = Math.exp(-progress * 2.2) * fade * 1.8
    point(ctx, spark.white ? sky.white : sky.gold, px, py, spark.size + 2.5, spark.size + 2.5, visible)
  }
}
export function lotteryEffects(canvas, read) {
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return
  const sky = makeSky()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let width = 1, height = 1, frameId, geometry, countBefore = -1

  function frame(now) {
    const { theme, animation, people, celebration, background } = read()
    const themeKey = theme === 'purple' ? 'purple' : 'galaxy'
    const palette = THEMES[themeKey]
    const time = reduced.matches ? 0 : now / 1000
    const age = animation ? Math.max(0,now - animation.startedAt) : 0
    const activity = !reduced.matches && animation
    const energy = activity ? Math.sin(clamp(age / revealStartMs) * Math.PI) : 0
    if (countBefore !== people.length || !geometry) {
      countBefore = people.length
      geometry = starGeometry(countBefore, width, height)
    }
    const { slots, center } = geometry
    drawSky(ctx, sky, themeKey, width, height, time, energy, background)
    ctx.globalCompositeOperation = 'lighter'
    const lit = activity ? drawSweep(ctx, sky, themeKey, width, height, age) : null
    const winnerIds = activity ? animation.winnerIds : null
    const index = activity ? clamp(Math.floor((age - revealStartMs + 640) / revealStepMs), 0, revealCount(animation.winners) - 1) : -1
    const winnerId = index >= 0 ? animation.winners[index]?.personId : null
    const winnerAge = index >= 0 ? age - revealStartMs - index * revealStepMs : -Infinity
    let source

    for (const [positionIndex, person] of people.entries()) {
      const slot = slots[positionIndex]
      const drift = reduced.matches ? 0 : people.length > 34 ? 2.4 : 6
      const position = { x: slot.x + Math.sin(slot.angle + time * .73) * drift, y: slot.y + Math.cos(slot.angle + time * .59) * drift }
      const winning = winnerIds?.has(person.id)
      const active = winnerId === person.id
      if (active) source = position
      const ripple = lit?.(position) ?? 0
      const litWinner = active && winnerAge >= -640
      const scale = clamp(slot.fontSize * 1.65, 11, 35)
      const sprite = person.won || litWinner ? sky.gold : sky.palettes[themeKey][positionIndex % 3]
      point(ctx, sprite, position.x, position.y - 3, scale * (1 + ripple), scale * (1 + ripple),
        .78 + ripple + Math.sin(time * 1.8 + slot.angle) * .17)
      point(ctx, sky.white, position.x, position.y - 3, 4.6, 4.6, .98)
      if (ripple > .12 || litWinner || (winning && winnerAge >= 0)) {
        point(ctx, litWinner || winning ? sky.gold : sky.white, position.x, position.y - 3, scale * 2.5, scale * 2.5,
          litWinner ? .54 : Math.max(ripple * .44, winning ? .19 : 0))
      }
      ctx.globalCompositeOperation = 'source-over'
      const opacity = winnerAge >= 0 && !active ? (winning ? .9 : .54) : .98
      label(ctx, person.name, position.x, position.y + 5, slot.maxNameWidth, slot.fontSize,
        person.won || litWinner ? '#ffe0a1' : palette.ink, opacity)
      ctx.globalCompositeOperation = 'lighter'
    }
    if (activity && source) {
      if (winnerAge >= -640 && winnerAge < 0) {
        drawTransfer(ctx, sky, source, center, (winnerAge + 640) / 640, themeKey, width, height)
      } else if (winnerAge >= 0) {
        drawBurst(ctx, sky, center.x, center.y, winnerAge / 1000, Math.min(width * .69, height), themeKey)
      }
    }
    if (!reduced.matches && celebration) drawBurst(ctx, sky, center.x, center.y,
      (now - celebration) / 1000, Math.min(width * .62, height), themeKey, .67)
    ctx.globalAlpha = 1

    if (!reduced.matches && !document.hidden) requestFrame()
  }
  function resize() {
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    const dpr = Math.min(devicePixelRatio || 1, 1.75, Math.sqrt(2800000 / (width * height)))
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.max(1, Math.round(height * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    geometry = undefined
    requestFrame()
  }
  function requestFrame() {
    cancelAnimationFrame(frameId)
    frameId = requestAnimationFrame(frame)
  }
  const size = new ResizeObserver(resize)
  size.observe(canvas)
  document.addEventListener('visibilitychange', requestFrame)
  reduced.addEventListener('change', requestFrame)
  resize()
  return requestFrame
}
