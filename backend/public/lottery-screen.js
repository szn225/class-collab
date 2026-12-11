import { lotteryEffects, revealStartMs, revealStepMs, revealTailMs, revealCount } from './lottery-effects.js'

const element = id => document.getElementById(id)
const authKey = 'hui.lottery.host'
const pendingKey = 'hui.lottery.pending'
const readSession = key => {
  try { return sessionStorage.getItem(key) } catch { return null }
}
function writeSession(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch {}
}
const fragment = new URLSearchParams(location.hash.slice(1))
const incoming = fragment.get('host')
if (incoming) {
  if (incoming !== readSession(authKey)) writeSession(pendingKey, null)
  writeSession(authKey, incoming)
  history.replaceState(null, '', location.pathname)
}
const credential = incoming || readSession(authKey)
let pending
try { pending = JSON.parse(readSession(pendingKey)) } catch { writeSession(pendingKey, null) }

const statusLabels = { ready: '准备开奖', drawing: '抽奖进行中', completed: '全部奖项已抽完', closed: '本场抽奖已结束' }
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
let snapshot, selected, online = false, busy = false, revealed, polling, expired = false
let animation = null, celebration = null, shownAnnouncement = null, awardOptionsKey = ''
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
const message = value => { element('message').textContent = value }
const remaining = award => award.limit - award.drawn
const sceneNames = { galaxy: '星河抽奖', purple: '紫幕幸运' }

async function call(action, body = {}) {
  let reply, result
  try {
    reply = await fetch('/api/v2/lottery/screen/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + credential },
      body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(10000)
    })
    result = await reply.json()
  } catch {
    throw new Error('连接中断，暂时无法确认服务器结果')
  }
  if (!reply.ok || !result.ok) throw Object.assign(new Error(result.error || '服务暂不可用'), { status: reply.status })
  return result.data
}

function span(value) {
  const node = document.createElement('span')
  node.textContent = value
  return node
}

function render() {
  if (!snapshot) return
  document.title = snapshot.name + ' · 现场抽奖'
  const body = document.body.dataset
  const style = snapshot.screenTheme
  body.theme = style?.renderer ?? snapshot.theme ?? 'galaxy'
  document.body.style.setProperty('--scene', style?.accent || null)
  document.body.style.setProperty('--ground', style?.background || null)
  body.phase = animation ? animation.phase : revealed ? 'result' : 'ready'
  body.offline = String(!online)
  element('scene-name').textContent = style?.name ?? sceneNames[body.theme] ?? sceneNames.galaxy
  element('activity').textContent = snapshot.name
  const enoughPeople = snapshot.totalPrizes <= snapshot.people.length
  const statusLabel = snapshot.status === 'ready'
    ? (!snapshot.awards.length ? '请先设置奖项' : !enoughPeople ? '等待补充抽奖名单' : statusLabels.ready)
    : statusLabels[snapshot.status]
  element('connection').textContent = online ? (animation ? '抽奖进行中' : statusLabel) : '连接中断，正在重连'
  const available = snapshot.awards.filter(award => remaining(award) > 0)
  const award = available.find(award => award.id === selected) ?? available[0]
  selected = award?.id
  const resultAward = snapshot.awards.find(award => award.id === revealed?.awardId)
  const drawingAward = snapshot.awards.find(item => item.id === pending?.awardId)
  const stageLabel = element('stage-label')
  stageLabel.hidden = !resultAward && !drawingAward && !award
  stageLabel.textContent = resultAward
    ? (snapshot.status === 'completed' ? '抽奖已完成' : '开奖结果')
    : animation ? ({ scanning: '搜寻星场', locking: '锁定中奖星', revealing: '揭晓时刻' })[animation.phase]
    : '当前奖项'
  element('award').textContent = resultAward?.name ?? drawingAward?.name ?? award?.name ?? statusLabel
  const prize = resultAward?.prize ?? drawingAward?.prize ?? award?.prize
  element('prize').hidden = !prize
  element('prize').textContent = prize ?? ''
  const ended = ['completed', 'closed'].includes(snapshot.status)
  const drawn = snapshot.awards.reduce((sum, award) => sum + award.drawn, 0)
  element('progress').textContent = (ended ? '' : '可抽 ' + snapshot.candidates.length + ' 人 · ') +
    '已抽 ' + drawn + ' / ' + snapshot.totalPrizes + ' 名'
  element('controls').hidden = false
  const selector = element('awards')
  const options = available.map(item => [item.id, item.name + ' · 余 ' + remaining(item) + ' 名'])
  const optionsKey = JSON.stringify(options)
  if (optionsKey !== awardOptionsKey) {
    selector.replaceChildren(...options.map(([id, label]) => new Option(label, id)))
    awardOptionsKey = optionsKey
  }
  selector.value = selected ?? ''
  element('award-control').hidden = !available.length
  const mayContinue = award && enoughPeople && ['drawing', 'ready'].includes(snapshot.status)
  const canDraw = online && !busy && !pending && !revealed && mayContinue
  element('continue').hidden = !revealed || !mayContinue
  element('continue').disabled = !online || busy || !!pending
  element('one').hidden = element('remaining').hidden = !mayContinue || !!revealed
  selector.disabled = busy || !!pending || !available.length || snapshot.status === 'closed'
  element('one').disabled = !canDraw || snapshot.candidates.length < 1
  element('remaining').disabled = !canDraw || snapshot.candidates.length < remaining(award)
  element('retry').hidden = !pending || busy
  element('retry').disabled = busy || !online
  const contestants = element('contestants')
  if (contestants.open) {
    contestantNames()
    if (busy) contestants.open = false
  }
  contestants.hidden = busy || !snapshot.people?.length
  const spotlight = element('spotlight')
  const announcement = animation?.announcement ?? null
  spotlight.hidden = !announcement
  if (announcement && announcement !== shownAnnouncement) {
    element('spotlight-name').textContent = announcement
    const length = Array.from(announcement).length
    spotlight.dataset.long = length > 21 ? 'extended' : String(length > 7)
    spotlight.classList.remove('spotlight-in')
    void spotlight.offsetWidth
    spotlight.classList.add('spotlight-in')
  }
  shownAnnouncement = announcement
  element('result').hidden = !revealed
  element('result-title').textContent = revealed ? '本批中奖 · ' + revealed.winners.length + ' 人' : ''
  const winners = element('winners')
  winners.dataset.count = String(revealed?.winners.length ?? 0)
  winners.replaceChildren(...(revealed?.winners ?? []).map(winner => span(winner.name)))
  const archive = element('history')
  archive.replaceChildren(...snapshot.batches.map(batch => {
    const row = document.createElement('p')
    row.textContent = (snapshot.awards.find(award => award.id === batch.awardId)?.name ?? '奖项') + ' · ' +
      new Date(batch.drawnAt).toLocaleString() + ' · ' + batch.winners.map(winner => winner.name).join('、')
    return row
  }))
  element('history-button').disabled = busy || !snapshot.batches.length
  redrawSky?.()
}

function disconnect() {
  expired = true
  snapshot = revealed = pending = null
  online = false
  writeSession(authKey, null)
  writeSession(pendingKey, null)
  element('activity').textContent = '现场抽奖助手'
  element('award').textContent = '链接已失效'
  element('connection').textContent = '请向活动创建者获取新的主持人链接'
  element('progress').textContent = ''
  for (const id of ['controls', 'contestants', 'result', 'history', 'prize', 'spotlight', 'stage-label']) element(id).hidden = true
  for (const id of ['contestant-names', 'winners', 'history', 'prize', 'spotlight-name']) element(id).replaceChildren()
  animation = celebration = shownAnnouncement = null
  redrawSky?.()
  document.title = '现场抽奖助手'
  message('')
}

function schedule() {
  clearTimeout(polling)
  if (credential && !expired) polling = setTimeout(poll, 3000)
}
async function poll() {
  if (busy) return schedule()
  try {
    const update = await call('state')
    if (expired || busy || (snapshot && update.revision < snapshot.revision)) return
    const latest = update.batches.at(-1)
    if (!snapshot || (latest && latest.id !== snapshot.batches.at(-1)?.id)) revealed = latest
    snapshot = update
    online = true
    message(pending ? '请核对上次开奖结果，再继续操作。' : '')
  } catch (error) {
    if (expired || busy) return
    if (error.status === 401) return disconnect()
    online = false
    message(error.message)
  } finally {
    render()
    schedule()
  }
}
function contestantNames() {
  const people = snapshot?.people ?? []
  element('contestant-names').replaceChildren(...people.map(person => {
    const label = span(person.name)
    if (person.won) label.className = 'won'
    return label
  }))
}
element('contestants').addEventListener('toggle', () => {
  if (element('contestants').open) contestantNames()
})

async function animateBatch(batch, people) {
  if (reduceMotion.matches || !batch.winners.length) return
  animation = {
    startedAt: performance.now(), phase: 'scanning', winners: batch.winners, people,
    winnerIds: new Set(batch.winners.map(winner => winner.personId)), announcement: null
  }
  message('')
  render()
  const waitUntil = async offset => pause(Math.max(0, animation.startedAt + offset - performance.now()))
  await waitUntil(revealStartMs - 640)
  animation.phase = 'locking'
  render()
  const count = revealCount(batch.winners)
  for (let index = 0; index < count; index++) {
    await waitUntil(revealStartMs + index * revealStepMs)
    animation.phase = 'revealing'
    animation.announcement = batch.winners.length > 6 ? '恭喜中奖' : batch.winners[index].name
    // Keep same-name labels distinguishable by replaying the reveal for each star.
    shownAnnouncement = null
    render()
    const rest = index === count - 1 ? revealTailMs : revealStepMs
    await waitUntil(revealStartMs + index * revealStepMs + rest)
  }
}
async function draw(mode) {
  if (busy || expired || !online || (!pending && (!selected || !mode || revealed))) return
  if (!pending) {
    pending = { awardId: selected, revision: snapshot.revision, mode, requestId: crypto.randomUUID() }
    writeSession(pendingKey, JSON.stringify(pending))
  }
  busy = true
  revealed = celebration = null
  element('history').hidden = true
  element('history-button').setAttribute('aria-expanded', 'false')
  render()
  message('正在提交开奖请求')
  try {
    const result = await call('draw', pending)
    const peopleBefore = snapshot.people ?? snapshot.candidates
    online = true
    await animateBatch(result.batch, peopleBefore)
    snapshot = result.snapshot
    revealed = result.batch
    celebration = reduceMotion.matches ? null : performance.now()
    pending = null
    writeSession(pendingKey, null)
    message('开奖结果已保存')
  } catch (error) {
    if (error.status === 401) return disconnect()
    if (error.status && error.status < 500) {
      pending = null
      writeSession(pendingKey, null)
      revealed = snapshot?.batches.at(-1)
    }
    message(error.message)
  } finally {
    busy = false
    animation = null
    render()
    schedule()
  }
}

element('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch { message('此浏览器暂时无法进入全屏') }
}
document.addEventListener('fullscreenchange', () => {
  element('fullscreen').textContent = document.fullscreenElement ? '退出全屏' : '全屏'
})
element('awards').onchange = event => { selected = event.target.value; revealed = null; render() }
element('one').onclick = () => draw('one')
element('remaining').onclick = () => draw('remaining')
element('retry').onclick = () => draw()
element('continue').onclick = () => {
  revealed = null
  message('')
  render()
  element('one').focus()
}
element('history-button').onclick = event => {
  const archive = element('history')
  archive.hidden = !archive.hidden
  event.target.setAttribute('aria-expanded', String(!archive.hidden))
  if (!archive.hidden) archive.focus()
}

const redrawSky = lotteryEffects(element('stars'), () => ({
  theme: snapshot?.screenTheme?.renderer ?? snapshot?.theme,
  background: snapshot?.screenTheme?.background,
  animation,
  celebration,
  people: animation?.people ?? snapshot?.people ?? snapshot?.candidates ?? []
}))
if (credential) poll()
else {
  element('award').textContent = '等待主持人连接'
  element('connection').textContent = '从小程序复制本活动的大屏地址'
}
