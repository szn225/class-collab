import { baseTheme, chooseScreenTheme, screenThemes, themeOptions, type ScreenEntitlements, type ScreenTheme } from './presentation'
import { randomInt } from 'node:crypto'
import { privateHash } from './identity'
import { audit, ensure, hash, id, record, text, type Row, type State } from './model'
import { confirmPointRule, pointRule } from './point-rules'

type Person = { id: string; name: string; note: string; sourcePersonId?: string }
type Award = { id: string; name: string; prize: string; limit: number }
type Winner = { personId: string; name: string }
type Batch = { id: string; awardId: string; winners: Winner[]; drawnAt: number; mode: string; revision: number; requestId: string; generation: string }
type Source = { checkinId: string; name: string; round: number; scope: 'signed' | 'all'; importedAt: number }
export type Lottery = ScreenEntitlements & {
  id: string; name: string; ownerId: string; revision: number; createdAt: number
  people: Person[]; awards: Award[]; batches: Batch[]; source?: Source
  excludedSourcePeople?: string[]
  screen: { generation: string; hash: string }
  theme?: string
  screenTheme?: ScreenTheme
  paidPoints: number; closedAt?: number; legacyKey?: string
}

export const LOTTERY_READS = ['lottery.list', 'lottery.get', 'lottery.checkins', 'lottery.checkin.quote', 'lottery.import.preview', 'lottery.screen.link']
const credential = (generation: string) => privateHash('lottery-screen-v1:' + generation)
function newScreen() {
  const generation = id()
  return { generation, hash: hash(credential(generation)) }
}
function accessible(s: State, key: unknown, user: Row) {
  const lottery = s.lotteries?.find(item => item.id === key)
  ensure(lottery && lottery.ownerId === user.id, '活动不存在或无权访问', 404, 'LOTTERY_NOT_FOUND')
  return lottery
}
function publicBatch({ id, awardId, winners, drawnAt }: Batch) {
  return { id, awardId, winners, drawnAt }
}
function progress(lottery: Lottery) {
  const won = new Set<string>()
  const drawn = new Map<string, number>()
  for (const batch of lottery.batches) {
    for (const winner of batch.winners) won.add(winner.personId)
    drawn.set(batch.awardId, (drawn.get(batch.awardId) ?? 0) + batch.winners.length)
  }
  const awards = lottery.awards.map(award => ({
    ...award,
    drawn: drawn.get(award.id) ?? 0
  }))
  const totalPrizes = awards.reduce((sum, award) => sum + award.limit, 0)
  const status = totalPrizes && won.size === totalPrizes ? 'completed'
    : lottery.closedAt !== undefined ? 'closed'
    : won.size ? 'drawing' : 'ready'
  return { won, awards, totalPrizes, status }
}
export function lotterySummary(lottery: Lottery) {
  return summary(lottery, progress(lottery))
}
function summary(lottery: Lottery, { awards, won, status, totalPrizes }: ReturnType<typeof progress>) {
  const { id, name, source, createdAt, revision, paidPoints, legacyKey } = lottery
  return { id, name, source, createdAt, revision, paidPoints, legacyKey, status, totalPrizes,
    peopleCount: lottery.people.length, drawn: won.size, awardCount: awards.length, lastDrawAt: lottery.batches.at(-1)?.drawnAt ?? null }
}
function lotteryTheme(s: State, item: Lottery) {
  return item.screenTheme ?? screenThemes.lottery.find(theme => theme.id === item.theme) ?? baseTheme(s, 'lottery')
}
function details(s: State, item: Lottery) {
  const state = progress(item)
  return { ...summary(item, state), theme: item.theme ?? 'galaxy', themes: themeOptions(s, 'lottery', lotteryTheme(s, item), item),
    screenBalance: s.users.find(user => user.id === item.ownerId)?.balance, locked: item.batches.length > 0 || item.closedAt !== undefined, awards: state.awards,
    people: item.people.map(person => ({ ...person, won: state.won.has(person.id) })), batches: item.batches.map(publicBatch) }
}
export function replayLottery(s: State, command: string, result: Row, user: Row) {
  if (command === 'lottery.delete') {
    ensure(result.ownerId === user.id, '没有删除权限', 403)
    return { id: result.id, deleted: true }
  }
  return details(s, accessible(s, result.id, user))
}
function ownedCheckins(s: State, user: Row) {
  return (s.checkins ?? []).filter(project => project.ownerId === user.id)
}
function checkinSource(s: State, user: Row, checkinId: unknown) {
  const project = ownedCheckins(s, user).find(project => project.id === checkinId)
  ensure(project, '只有签到项创建者可以导入人员', 403)
  return project
}
function linkedCheckinLottery(s: State, project: Row, user: Row) {
  const candidates = (s.lotteries ?? []).filter(item => item.ownerId === user.id && item.source?.checkinId === project.id)
  return candidates.find(item => item.id === project.independentLotteryId)
    ?? candidates.reduce<Lottery | undefined>((first, item) => !first || item.createdAt < first.createdAt ? item : first, undefined)
}
function currentCheckinRound(s: State, user: Row, input: Row) {
  const project = checkinSource(s, user, input.checkinId)
  const round = project.rounds.at(-1)
  ensure(round?.number === input.round, '签到轮次已变更，请刷新后重试', 409, 'LOTTERY_SOURCE_ROUND')
  ensure(round.people.length > 0, '本轮没有可导入的人员')
  return { project, round }
}
function importedPeople(s: State, user: Row, input: Row) {
  const project = checkinSource(s, user, input.checkinId)
  const round = project.rounds.find((round: Row) => round.number === input.round)
  ensure(round, '签到轮次不存在', 404)
  ensure(input.scope === 'signed' || input.scope === 'all', '请选择导入范围')
  return scopedPeople(project, round, input.scope)
}
function scopedPeople(project: Row, round: Row, scope: Source['scope']) {
  const signed = new Set(round.records.map((record: Row) => record.personId))
  const people: { sourcePersonId: string; name: string }[] = round.people
    .filter((person: Row) => scope === 'all' || signed.has(person.id))
    .map((person: Row) => ({ sourcePersonId: person.id, name: person.name }))
  return { people, name: project.name as string, signed: signed.size, total: round.people.length }
}

function personFields(input: Row) {
  ensure(input && typeof input === 'object', '名单格式无效')
  return { name: text(input.name, 40, true), note: text(input.note, 100) }
}
function validatePeople(people: Person[]) {
  ensure(people.length <= 500, '参与名单最多 500 人')
  const names = new Map<string, Set<string>>()
  for (const person of people) {
    const notes = names.get(person.name) ?? new Set<string>()
    ensure(!notes.size || (person.note && !notes.has('') && !notes.has(person.note)), '同名人员请填写不同备注以区分：' + person.name)
    notes.add(person.note)
    names.set(person.name, notes)
  }
  return people
}
function manualPeople(value: unknown) {
  ensure(Array.isArray(value) && value.length <= 500, '参与名单最多 500 人')
  return value.map(person => ({ id: id(), ...personFields(person) }))
}

function configuredAwards(value: unknown): Award[] {
  ensure(Array.isArray(value) && value.length >= 1 && value.length <= 20, '请设置 1–20 个奖项')
  const awards = value.map(award => {
    ensure(award && typeof award === 'object', '奖项格式无效')
    ensure(Number.isSafeInteger(award.limit) && award.limit >= 1 && award.limit <= 500, '名额须为 1–500 的整数')
    return { id: id(), name: text(award.name, 30, true), prize: text(award.prize, 80), limit: award.limit }
  })
  ensure(new Set(awards.map(award => award.name)).size === awards.length, '奖项名称不能重复')
  ensure(awards.reduce((sum, award) => sum + award.limit, 0) <= 500, '奖项总名额最多 500 名')
  return awards
}

export function executeLottery(s: State, command: string, b: Row, user: Row, now: number): Row {
  const items = s.lotteries ?? []
  if (command === 'lottery.list') return { ...pointRule(s, 'lotteryCreate'), balance: user.balance,
    items: items.filter(item => item.ownerId === user.id).slice().reverse()
      .map(item => ({ ...lotterySummary(item), owner: true })) }
  if (command === 'lottery.checkins') return { items: ownedCheckins(s, user).map(project => ({
    id: project.id, name: project.name, rounds: project.rounds.map((round: Row) => ({
      number: round.number, total: round.people.length, signed: round.records.length
    }))
  })) }
  if (command === 'lottery.import.preview') return lotteryPreview(s, user, b)
  if (command === 'lottery.checkin.quote') {
    const project = checkinSource(s, user, b.checkinId)
    const linked = linkedCheckinLottery(s, project, user)
    if (linked) return { lotteryId: linked.id, name: linked.name, count: linked.people.length, price: 0, enabled: true, balance: user.balance }
    const { round } = currentCheckinRound(s, user, b)
    return { ...pointRule(s, 'lotteryCreate'), name: project.name, count: round.people.length, balance: user.balance }
  }
  if (command === 'lottery.create' || command === 'lottery.createFromCheckin') {
    if (command === 'lottery.createFromCheckin') {
      const project = checkinSource(s, user, b.checkinId)
      const linked = linkedCheckinLottery(s, project, user)
      if (linked) {
        project.independentLotteryId = linked.id
        return details(s, linked)
      }
    }
    const price = confirmPointRule(s, 'lotteryCreate', b.confirmPrice, 'LOTTERY_PRICE')
    ensure(user.balance >= price, '点数不足，无法创建抽奖活动', 409, 'LOTTERY_BALANCE')
    ensure(items.filter(item => item.ownerId === user.id && !item.closedAt && progress(item).status !== 'completed').length < 30, '进行中的抽奖活动已达到上限')
    let source: Source | undefined
    let people: Person[]
    let name = b.name
    const awards = command === 'lottery.createFromCheckin' ? [] : configuredAwards(b.awards)
    if (command === 'lottery.createFromCheckin') {
      const { project, round } = currentCheckinRound(s, user, b)
      name = project.name
      source = { checkinId: project.id, name, round: round.number, scope: 'all', importedAt: now }
      people = round.people.map((person: Row) => ({ id: id(), sourcePersonId: person.id, name: person.name, note: '' }))
    } else if (b.source) {
      const { checkinId, round, scope } = b.source
      const preview = importedPeople(s, user, { checkinId, round, scope })
      ensure(b.previewHash === hash(JSON.stringify(preview.people)), '签到名单已变化，请重新预览', 409, 'LOTTERY_IMPORT_CHANGED')
      source = { checkinId, name: preview.name, round, scope, importedAt: now }
      people = preview.people.map(person => ({ id: id(), ...person, note: '' }))
    } else people = manualPeople(b.people === undefined ? [] : b.people)
    const item: Lottery = { id: id(), name: text(name, 40, true), ownerId: user.id, revision: 1,
      createdAt: now, source, people: validatePeople(people), awards, batches: [],
      screen: newScreen(), paidPoints: price }
    ;(s.lotteries ??= []).push(item)
    if (command === 'lottery.createFromCheckin') checkinSource(s, user, b.checkinId).independentLotteryId = item.id
    item.screenTheme = baseTheme(s, 'lottery')
    item.theme = item.screenTheme.id
    if (price) record(s, user, -price, 0, 'lottery_create', item.id, now, '创建现场抽奖：' + item.name)
    audit(s, user.id, command, item.id, '创建抽奖活动', now)
    return details(s, item)
  }
  const item = accessible(s, b.lotteryId, user)
  if (command === 'lottery.get') {
    return b.ifRevision === item.revision ? { id: item.id, revision: item.revision, unchanged: true,
      themes: themeOptions(s, 'lottery', lotteryTheme(s, item), item), screenBalance: user.balance } : details(s, item)
  }
  if (command === 'lottery.screen.link') return { url: '/lottery-screen.html#host=' + credential(item.screen.generation) }
  ensure(b.revision === item.revision, '活动已有更新，请刷新后重试', 409, 'LOTTERY_CONFLICT')
  const editable = () => ensure(!item.batches.length && item.closedAt === undefined, '活动已锁定', 409, 'LOTTERY_LOCKED')
  const canSupplement = () => {
    const { status } = progress(item)
    ensure(status === 'ready' || status === 'drawing', '活动已结束，无法补充名单', 409, 'LOTTERY_LOCKED')
  }
  switch (command) {
    case 'lottery.people.add': {
      canSupplement()
      const additions = manualPeople(b.people)
      ensure(additions.length, '还未填写参与人员')
      item.people = validatePeople([...item.people, ...additions])
      break
    }
    case 'lottery.people.import': {
      canSupplement()
      const source = b.source ?? item.source
      ensure(source, '请选择要导入的签到项')
      const preview = lotteryPreview(s, user, source)
      if (b.source) ensure(b.previewHash === preview.previewHash, '签到名单已变化，请重新预览', 409, 'LOTTERY_IMPORT_CHANGED')
      const existing = new Set([...item.people.map(person => person.sourcePersonId), ...(item.excludedSourcePeople ?? [])])
      const additions = preview.people.filter(person => !existing.has(person.sourcePersonId))
      item.people = validatePeople([...item.people, ...additions.map(person => ({ ...person, id: id(), note: '' }))])
      if (!item.source && b.source) {
        item.source = { checkinId: source.checkinId, name: preview.name, round: source.round, scope: source.scope, importedAt: now }
      }
      break
    }
    case 'lottery.people.edit':
    case 'lottery.people.remove': {
      editable()
      const index = item.people.findIndex(person => person.id === b.personId)
      ensure(index >= 0, '参与人员不存在', 404)
      if (command === 'lottery.people.remove') {
        const { sourcePersonId } = item.people[index]
        if (sourcePersonId) (item.excludedSourcePeople ??= []).push(sourcePersonId)
        item.people.splice(index, 1)
      }
      else {
        item.people[index] = { ...item.people[index], ...personFields(b) }
        validatePeople(item.people)
      }
      break
    }
    case 'lottery.awards.save': {
      editable()
      item.awards = configuredAwards(b.awards)
      break
    }
    case 'lottery.settings.save': {
      editable()
      const name = text(b.name, 40, true)
      const awards = configuredAwards(b.awards)
      item.name = name
      item.awards = awards
      break
    }
    case 'lottery.rename':
      editable()
      item.name = text(b.name, 40, true)
      break
    case 'lottery.screen.rotate':
      ensure(b.confirm === true, '请确认作废原大屏链接')
      item.screen = newScreen()
      break
    case 'lottery.screen.theme':
      item.screenTheme = chooseScreenTheme(s, 'lottery', item, user, lotteryTheme(s, item), b, now)
      item.theme = item.screenTheme.id
      break
    case 'lottery.delete':
      ensure(b.confirm === true && !item.batches.length && !item.legacyKey, '只能删除从未开奖的非迁移活动')
      s.lotteries = items.filter(lottery => lottery !== item)
      for (const project of s.checkins ?? []) {
        if (project.independentLotteryId === item.id) delete project.independentLotteryId
      }
      audit(s, user.id, command, item.id, '删除未开奖活动', now)
      return { id: item.id, ownerId: user.id, deleted: true }
    default:
      ensure(false, '接口不存在', 404)
  }
  item.revision++
  audit(s, user.id, command, item.id, '更新抽奖活动', now)
  return details(s, item)
}

export function lotteryPreview(s: State, user: Row, b: Row) {
  const preview = importedPeople(s, user, b)
  return { ...preview, previewHash: hash(JSON.stringify(preview.people)) }
}
function screenView(item: Lottery) {
  const { awards, won, status, totalPrizes } = progress(item)
  return { name: item.name, theme: item.theme ?? 'galaxy', ...(item.screenTheme ? { screenTheme: item.screenTheme } : {}), revision: item.revision, awards, status, totalPrizes,
    people: item.people.map(person => ({ id: person.id, name: person.name, won: won.has(person.id) })),
    candidates: item.people.filter(person => !won.has(person.id)).map(person => ({ name: person.name, id: person.id })),
    batches: item.batches.map(publicBatch) }
}
export function executeLotteryScreen(s: State, command: string, b: Row, sessionHash: string, now: number) {
  const item = s.lotteries?.find(item => item.screen.hash === sessionHash)
  ensure(item && s.users.some(user => user.id === item.ownerId && user.state === 'active'), '大屏链接已失效', 401, 'SCREEN_EXPIRED')
  if (command === 'lottery.screen.state') return screenView(item)
  ensure(typeof b.requestId === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(b.requestId), '缺少有效操作标识')
  ensure(b.mode === 'one' || b.mode === 'remaining', '开奖方式无效')
  const old = item.batches.find(batch => batch.requestId === b.requestId && batch.generation === item.screen.generation)
  if (old) {
    ensure(old.awardId === b.awardId && old.mode === b.mode && old.revision === b.revision, '重复请求参数不同', 409)
    return { batch: publicBatch(old), snapshot: screenView(item) }
  }
  ensure(b.revision === item.revision, '抽奖状态已更新，请确认后重试', 409, 'LOTTERY_CONFLICT')
  const { awards, status, won, totalPrizes } = progress(item)
  ensure(status === 'ready' || status === 'drawing', '活动当前无法开奖', 409)
  ensure(awards.length, '请先设置奖项', 409)
  ensure(totalPrizes <= item.people.length, '参与人数不足，请补充名单或调整奖项名额', 409)
  const award = awards.find(award => award.id === b.awardId)
  ensure(award && award.drawn < award.limit, '请选择尚未抽完的奖项')
  const pool = item.people.filter(person => !won.has(person.id))
  const count = b.mode === 'one' ? 1 : award.limit - award.drawn
  ensure(pool.length >= count, '剩余候选人数不足', 409)
  const winners = Array.from({ length: count }, () => {
    const [person] = pool.splice(randomInt(pool.length), 1)
    return { personId: person.id, name: person.name }
  })
  const batch = { id: id(), awardId: award.id, winners, drawnAt: now, mode: b.mode,
    revision: item.revision, requestId: b.requestId, generation: item.screen.generation }
  item.batches.push(batch)
  item.revision++
  audit(s, item.ownerId, command, item.id, award.name + '，抽出 ' + count + ' 人', now)
  return { batch: publicBatch(batch), snapshot: screenView(item) }
}

export function lotteryExport(s: State, user: Row, key: unknown) {
  const item = accessible(s, key, user)
  const stamp = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai' })
  return [['活动名称', '奖项名称', '奖品', '批次', '中奖姓名', '开奖时间'], ...item.batches.flatMap((batch, index) => {
    const award = item.awards.find(award => award.id === batch.awardId)
    return batch.winners.map(winner => [item.name, award?.name ?? '', award?.prize ?? '', index + 1, winner.name, stamp.format(batch.drawnAt)])
  })]
}
