import { baseTheme, chooseScreenTheme, incentiveBeastTheme, themeCatalog, themeOptions, type ScreenTheme } from './presentation'
import { randomInt } from 'node:crypto'
import { audit, ensure, id, record, text, token, type Row, type State } from './model'
import { confirmPointRule, pointRule } from './point-rules'

export const INCENTIVE_READS = ['incentive.list', 'incentive.get', 'incentive.checkins', 'incentive.records', 'incentive.screen.link']
export const beasts = ['青龙', '白虎', '朱雀', '玄武', '九尾狐']
export const stages = ['灵兽蛋', '破壳期', '幼年体', '成长期', '成熟体', '觉醒体']
const thresholds = [0, 10, 30, 60, 100, 150]
const sources = ['add', 'deduct', 'checkin', 'reversal']
const projects = (s: State) => s.incentives ?? []
const owner = (a: Row, u: Row) => a.ownerId === u.id
// Existing issued links used the beast presentation before modes were introduced.
const screenMode = (a: Row): 'off' | 'points' | 'beast' => !a.screen ? 'off' : a.screen.mode ?? 'beast'
function selectedScreenTheme(s: State, a: Row): ScreenTheme {
  const current = a.screen?.theme
  if (screenMode(a) !== 'beast' || current?.renderer === 'beast') return current ?? baseTheme(s, 'incentive')
  const beast = themeCatalog(s, 'incentive').find(theme => theme.id === incentiveBeastTheme.id) ?? incentiveBeastTheme
  return { ...beast, background: current?.background || beast.background, accent: current?.accent || beast.accent }
}
function applyScreenTheme(a: Row, theme: ScreenTheme) {
  const mode = theme.renderer === 'beast' ? 'beast' : 'points'
  a.screen = { secret: a.screen?.secret ?? token(), mode, theme }
  if (mode === 'beast') {
    for (const person of a.people) if (!person.removed) person.beast ??= randomInt(beasts.length)
  }
}
const permitted = (a: Row, u: Row) => a.managers.some((m: Row) => m.userId === u.id && !m.removed)
export const incentiveProjectsFor = (s: State, u: Row) => projects(s).filter(a => permitted(a, u))

function projectOf(s: State, projectId: unknown, u: Row) {
  const a = projects(s).find(a => a.id === projectId)
  ensure(a, '积分项不存在', 404, 'INCENTIVE_NOT_FOUND')
  ensure(permitted(a, u), '没有积分项管理权限', 403, 'INCENTIVE_FORBIDDEN')
  return a
}

export function replayIncentive(s: State, receipt: Row, u: Row) {
  if (receipt.deleted && receipt.ownerId === u.id) return receipt
  projectOf(s, receipt.id, u)
  return receipt
}

function scoreRows(a: Row): Row[] {
  const showBeasts = screenMode(a) === 'beast'
  const totals = new Map<string, { earned: number; deducted: number }>()
  for (const e of a.entries) {
    if (e.voidedBy || e.source === 'reversal') continue
    const score = totals.get(e.personId) ?? { earned: 0, deducted: 0 }
    if (e.delta > 0) score.earned += e.delta
    else score.deducted -= e.delta
    totals.set(e.personId, score)
  }
  return a.people.filter((p: Row) => !p.removed).map((p: Row) => {
    const { earned, deducted } = totals.get(p.id) ?? { earned: 0, deducted: 0 }
    const beast = showBeasts ? p.beast ?? null : null
    const stage = beast === null ? null : a.thresholds.findLastIndex((threshold: number) => earned >= threshold)
    return { id: p.id, name: p.name, note: p.note, beast, earned, deducted, score: earned - deducted, stage }
  })
}

function summary(a: Row, u: Row) {
  return { id: a.id, name: a.name, owner: owner(a, u), revision: a.revision, count: a.people.filter((p: Row) => !p.removed).length }
}

function detail(s: State, a: Row, u: Row) {
  const selected = selectedScreenTheme(s, a)
  return {
    ...summary(a, u), people: scoreRows(a), thresholds: a.thresholds, beasts, stages,
    recordPeople: a.people.map(({id, name, removed}: Row) => ({id, name, removed: !!removed})),
    checkinId: a.checkinId, checkinName: s.checkins?.find(x => x.id === a.checkinId)?.name,
    code: owner(a, u) ? a.code : undefined,
    managers: owner(a, u) ? a.managers.filter((m: Row) => !m.removed && m.userId !== u.id) : [],
    screenMode: screenMode(a), screenEnabled: !!a.screen,
    screenReady: true, screenBalance: owner(a, u) ? u.balance : undefined,
    screenTheme: selected.id,
    screenThemes: themeOptions(s, 'incentive', selected, a)
  }
}

function newCode(s: State) {
  for (let i = 0; i < 100; i++) {
    const code = String(randomInt(100000, 1000000))
    if (!projects(s).some(a => a.code === code)) return code
  }
  throw new Error('code allocation failed')
}

function newPerson(name: string, note = '', assignBeast = false) {
  return { id: id(), name, note, beast: assignBeast ? randomInt(beasts.length) : null, removed: false }
}

function syncRoster(a: Row, checkin: Row) {
  const roster: Row[] = checkin.rounds.at(-1).people
  const bySource = new Map<string, Row>(a.people.filter((p: Row) => p.sourceProject === checkin.id).map((p: Row) => [p.sourcePerson, p]))
  const active = new Set(roster.map(p => p.id)), assignBeast = screenMode(a) === 'beast'
  for (const p of a.people) p.removed = p.sourceProject !== checkin.id || !active.has(p.sourcePerson)
  for (const p of roster) {
    const prior = bySource.get(p.id)
    if (prior) {
      Object.assign(prior, { name: p.name, note: p.note || '' })
      if (assignBeast) prior.beast ??= randomInt(beasts.length)
    } else a.people.push({ ...newPerson(p.name, p.note, assignBeast), sourceProject: checkin.id, sourcePerson: p.id })
  }
}

function connect(s: State, a: Row, checkinId: unknown, u: Row) {
  const checkin = s.checkins?.find(x => x.id === checkinId && x.ownerId === u.id)
  ensure(checkin, '请选择本人创建的签到项', 403)
  ensure(!a.checkinId, '请先解除当前签到关联', 409)
  a.checkinId = checkin.id
  syncRoster(a, checkin)
  importCheckinHistory(s, a, checkin)
}

function importCheckinHistory(s: State, activity: Row, checkin: Row) {
  const imported = new Set(activity.entries.map((e: Row) => e.checkinRecord))
  const people = new Map<string, Row>((activity.people as Row[]).filter(p => p.sourceProject === checkin.id)
    .map(p => [p.sourcePerson, p]))
  const users = new Map(s.users.map(user => [user.id, user.name]))
  const history: Row[] = []
  for (const round of checkin.rounds) {
    for (const record of round.records) {
      if (!(record.points > 0) || imported.has(record.id)) continue
      let person = people.get(record.personId)
      if (!person) {
        person = { ...newPerson(record.name), removed: true, sourceProject: checkin.id, sourcePerson: record.personId }
        activity.people.push(person)
        people.set(record.personId, person)
      }
      history.push({
        id: id(), personId: person.id, name: record.name, delta: record.points, source: 'checkin',
        operator: users.get(record.operatorId) || '签到同步', operatorId: record.operatorId,
        at: record.signedAt, reason: '第 ' + round.number + ' 轮签到', checkinRecord: record.id
      })
      imported.add(record.id)
    }
  }
  if (history.length) activity.entries = [...history, ...activity.entries].sort((a, b) => a.at - b.at)
  activity.checkinHistorySynced = checkin.id
  return history.length > 0
}

export function repairCheckinHistory(s: State, activities: Row[]) {
  const pending = activities.filter(a => a.checkinId && a.checkinHistorySynced !== a.checkinId)
  if (!pending.length) return false
  const checkins = new Map((s.checkins ?? []).map(checkin => [checkin.id, checkin]))
  let changed = false
  for (const activity of pending) {
    const checkin = checkins.get(activity.checkinId)
    if (!checkin) continue
    if (importCheckinHistory(s, activity, checkin)) activity.revision++
    changed = true
  }
  return changed
}

function ensureUniqueNames(names: string[], existing: string[] = []) {
  const used = new Set(existing)
  for (const name of names) {
    ensure(!used.has(name), '名单有重名，请用括号备注区分')
    used.add(name)
  }
}

function entry(a: Row, p: Row, delta: number, source: string, u: Row, now: number, reason: string, extra = {}) {
  const e = { id: id(), personId: p.id, name: p.name, delta, source, operator: u.name, operatorId: u.id, at: now, reason, ...extra }
  a.entries.push(e)
  return e
}

function reverse(a: Row, e: Row, u: Row, now: number, reason: string) {
  if (e.voidedBy) return
  const p = a.people.find((p: Row) => p.id === e.personId)
  e.voidedBy = entry(a, p, -e.delta, 'reversal', u, now, reason, { reverses: e.id }).id
}

export function syncCheckin(s: State, command: string, b: Row, result: Row, u: Row, now: number) {
  const linked = projects(s).filter(a => a.checkinId === b.checkinId)
  if (!linked.length) return
  const checkin = s.checkins?.find(x => x.id === b.checkinId)
  for (const a of linked) {
    if (command === 'checkin.delete') {
      a.checkinId = null
    } else if (command.startsWith('checkin.people.') || command === 'checkin.round') {
      syncRoster(a, checkin!)
    } else if (command === 'checkin.sign') {
      const p = a.people.find((p: Row) => !p.removed && p.sourceProject === b.checkinId && p.sourcePerson === b.personId)
      const signed = checkin!.rounds.at(-1).records.find((r: Row) => r.id === result.recordId)
      if (!p || !signed?.points || a.entries.some((e: Row) => e.checkinRecord === signed.id)) continue
      entry(a, p, signed.points, 'checkin', u, now, '第 ' + b.round + ' 轮签到', { checkinRecord: signed.id })
    } else if (command === 'checkin.sign.revoke') {
      const e = a.entries.find((e: Row) => e.checkinRecord === result.revokedRecordId)
      if (!e || e.voidedBy) continue
      reverse(a, e, u, now, '签到撤销')
    } else if (command !== 'checkin.settings') continue
    a.revision++
  }
}

export function incentiveExport(s: State, projectId: unknown, u: Row) {
  const a = projectOf(s, projectId, u)
  return { name: a.name, people: scoreRows(a), entries: a.entries as Row[] }
}

export function incentiveScreenProject(s: State, secret: unknown) {
  const a = typeof secret === 'string' && secret.length === 43 && projects(s).find(a => a.screen?.secret === secret)
  ensure(a, '大屏地址已失效', 404)
  return a
}

export function incentiveScreen(s: State, secret: unknown) {
  const a = incentiveScreenProject(s, secret)
  const mode = screenMode(a)
  const people = scoreRows(a).map(p => ({
    id: p.id, name: p.name, score: p.score, earned: p.earned,
    ...(mode === 'beast' ? { beast: p.beast, stage: p.stage } : {})
  }))
  const common = { name: a.name, revision: a.revision, mode, people, screenTheme: selectedScreenTheme(s, a) }
  return mode === 'beast' ? { ...common, thresholds: a.thresholds, beasts, stages } : common
}

export function executeIncentive(s: State, command: string, b: Row, u: Row, now: number) {
  if (command === 'incentive.list') {
    const meta = { ...pointRule(s, 'incentiveCreate'), balance: u.balance, name: u.name }
    if (b.metaOnly === true) return meta
    const items = incentiveProjectsFor(s, u).map(a => ({
      ...summary(a, u),
      lastRecordAt: (a.entries as Row[]).reduce<number | null>((latest, entry) => Math.max(latest ?? entry.at, entry.at), null)
    })).reverse()
    return { ...meta, items }
  }
  if (command === 'incentive.checkins') {
    return (s.checkins ?? []).filter(x => x.ownerId === u.id).map(({id, name, ended, rounds}) => ({
      id, name, ended, count: rounds.at(-1).people.length
    })).reverse()
  }
  if (command === 'incentive.create') {
    ensure(u.name, '请先完善个人资料')
    const price = confirmPointRule(s, 'incentiveCreate', b.confirmPrice, 'INCENTIVE_PRICE')
    ensure(projects(s).filter(a => owner(a, u)).length < 100, '积分项数量已达上限')
    ensure(b.names !== undefined || b.checkinId, '请填写成员名单或导入签到成员')
    let names: string[] = []
    if (b.names !== undefined) {
      ensure(!b.checkinId, '手填名单和签到导入只能选择一种')
      ensure(Array.isArray(b.names) && b.names.length > 0 && b.names.length <= 500, '请填写 1 至 500 名成员')
      names = b.names.map((name: unknown) => text(name, 40, true))
      ensureUniqueNames(names)
    }
    const a = { id: id(), name: text(b.name, 40, true), ownerId: u.id, revision: 1,
      checkinId: null, code: newCode(s), people: names.map(name => newPerson(name)), entries: [], thresholds: [...thresholds],
      managers: [{ userId: u.id, name: u.name }] }
    if (b.checkinId) connect(s, a, b.checkinId, u)
    record(s, u, -price, 0, 'incentive_create', a.id, now, '创建积分项：' + a.name)
    ;(s.incentives ??= []).push(a)
    audit(s, u.id, command, a.id, '创建积分项', now)
    return { id: a.id }
  }
  if (command === 'incentive.join') {
    ensure(typeof b.code === 'string' && /^\d{6}$/.test(b.code), '请输入 6 位管理密码')
    ensure(u.name, '请先完善个人资料')
    const a = projects(s).find(a => a.code === b.code)
    ensure(a, '管理密码无效或已更换', 404, 'INCENTIVE_CODE')
    const existing = a.managers.find((m: Row) => m.userId === u.id)
    ensure(!existing?.removed, '你已被移出，请联系创建者', 403)
    if (!existing) {
      ensure(a.managers.filter((m: Row) => !m.removed).length < 30, '协同管理者数量达到上限')
      a.managers.push({ userId: u.id, name: u.name })
      a.revision++
      audit(s, u.id, command, a.id, '通过密码加入协同管理', now)
    }
    return { id: a.id }
  }

  const a = projectOf(s, b.projectId, u)
  if (command === 'incentive.get') {
    if (Number.isSafeInteger(b.ifRevision) && b.ifRevision === a.revision) return { revision: a.revision, unchanged: true, ...(b.includeScreenThemes ? { screenThemes: themeOptions(s, 'incentive', selectedScreenTheme(s, a), a), screenBalance: owner(a, u) ? u.balance : undefined } : {}) }
    return detail(s, a, u)
  }
  if (command === 'incentive.records') {
    const offset = b.offset ?? 0
    ensure(Number.isSafeInteger(offset) && offset >= 0, '分页参数无效')
    ensure(!b.source || sources.includes(b.source), '积分来源无效')
    for (const value of [b.from, b.to]) ensure(value === undefined || Number.isSafeInteger(value), '时间范围无效')
    const items: Row[] = []
    let skipped = 0
    for (let index = a.entries.length - 1; index >= 0; index--) {
      const e = a.entries[index]
      if ((b.personId && e.personId !== b.personId) || (b.source && e.source !== b.source) ||
        (b.from !== undefined && e.at < b.from) || (b.to !== undefined && e.at >= b.to)) continue
      if (skipped < offset) { skipped++; continue }
      if (items.length === 50) return { items, more: true }
      items.push(e)
    }
    return { items, more: false }
  }
  if (command === 'incentive.screen.link') {
    ensure(a.screen, '请先生成大屏地址', 409)
    return { secret: a.screen.secret }
  }
  if (['incentive.rename', 'incentive.delete', 'incentive.link', 'incentive.unlink',
    'incentive.thresholds', 'incentive.manager.remove', 'incentive.code.rotate', 'incentive.screen.rotate', 'incentive.screen.configure', 'incentive.screen.theme'].includes(command)) {
    ensure(owner(a, u), '只有创建者可以进行此操作', 403, 'INCENTIVE_FORBIDDEN')
    ensure(b.revision === a.revision, '积分项已更新，请刷新后重试', 409, 'INCENTIVE_CONFLICT')
  }
  if (command === 'incentive.delete') {
    ensure(b.confirm === true, '请再次确认删除积分项')
    s.incentives = projects(s).filter(x => x.id !== a.id)
    audit(s, u.id, command, a.id, '删除积分项', now)
    return { id: a.id, deleted: true, ownerId: u.id }
  }

  let entryIds: string[] | undefined
  if (command === 'incentive.score') {
    ensure(Number.isSafeInteger(b.delta) && b.delta !== 0 && Math.abs(b.delta) <= 999999, '请输入 1–999999 的整数分值')
    ensure(Array.isArray(b.personIds) && b.personIds.length > 0 && b.personIds.length <= 500, '请选择成员')
    const ids = new Set(b.personIds)
    const people = a.people.filter((p: Row) => !p.removed && ids.has(p.id))
    ensure(ids.size === b.personIds.length && people.length === ids.size, '名单已变更，请刷新后重试', 409)
    const reason = text(b.reason, 100)
    entryIds = people.map((p: Row) => entry(a, p, b.delta, b.delta > 0 ? 'add' : 'deduct', u, now, reason).id)
  } else if (command === 'incentive.people.add') {
    ensure(!a.checkinId, '请在签到项维护名单', 409)
    ensure(Array.isArray(b.names) && b.names.length > 0 && b.names.length + summary(a, u).count <= 500, '每个积分项最多 500 名成员')
    const names = b.names.map((name: unknown) => text(name, 40, true))
    ensureUniqueNames(names, a.people.filter((person: Row) => !person.removed).map((person: Row) => person.name))
    const note = text(b.note, 100)
    const assignBeast = screenMode(a) === 'beast'
    a.people.push(...names.map((name: string) => newPerson(name, note, assignBeast)))
  } else if (command === 'incentive.people.edit' || command === 'incentive.people.remove') {
    const p = a.people.find((p: Row) => p.id === b.personId && !p.removed)
    ensure(p, '成员已移除', 404)
    ensure(!a.checkinId || command === 'incentive.people.edit' && b.name === undefined && b.note === undefined, '请在签到项维护名单', 409)
    if (command === 'incentive.people.remove') p.removed = true
    else {
      const name = b.name === undefined ? p.name : text(b.name, 40, true)
      const note = b.note === undefined ? p.note : text(b.note, 100)
      if (name !== p.name) ensure(!a.people.some((person: Row) => !person.removed && person.name === name), '名单有重名，请用括号备注区分')
      if (b.beast !== undefined) {
        ensure(screenMode(a) === 'beast', '请先启用灵兽养成大屏', 409)
        ensure(Number.isInteger(b.beast) && b.beast >= 0 && b.beast < beasts.length, '灵兽类型无效')
        p.beast = b.beast
      }
      Object.assign(p, { name, note })
    }
  } else if (command === 'incentive.rename') a.name = text(b.name, 40, true)
  else if (command === 'incentive.link') connect(s, a, b.checkinId, u)
  else if (command === 'incentive.unlink') {
    repairCheckinHistory(s, [a])
    a.checkinId = null
  }
  else if (command === 'incentive.thresholds') {
    const values = b.thresholds
    ensure(Array.isArray(values) && values.length === stages.length && values[0] === 0 &&
      values.every((v, i) => Number.isSafeInteger(v) && v <= 99999999 && (!i || v > values[i - 1])), '成长阈值须从 0 开始并严格递增')
    a.thresholds = [...values]
  } else if (command === 'incentive.code.rotate') {
    a.code = newCode(s)
    a.managers = a.managers.filter((m: Row) => m.userId === u.id)
  } else if (command === 'incentive.manager.remove') {
    const m = a.managers.find((m: Row) => m.userId === b.userId && !m.removed && m.userId !== u.id)
    ensure(m, '协同管理者已移除', 404)
    m.removed = true
  } else if (command === 'incentive.screen.configure') {
    const mode = b.mode
    ensure(['off', 'points', 'beast'].includes(mode), '请选择有效的大屏展示方式')
    const selected = a.screen && selectedScreenTheme(s, a)
    if (mode === 'off') {
      if (selected && !a.unlockedScreenThemes?.some((theme: Row) => theme.id === selected.id)) (a.unlockedScreenThemes ??= []).push(selected)
      delete a.screen
    } else {
      const defaults = mode === 'beast' ? incentiveBeastTheme : baseTheme(s, 'incentive')
      const theme = chooseScreenTheme(s, 'incentive', a as Row & { id: string }, u, selected,
        { ...b, theme: screenMode(a) === mode ? selected.id : defaults.id }, now)
      applyScreenTheme(a, theme)
    }
    audit(s, u.id, command, a.id, '修改大屏展示方式', now)
  } else if (command === 'incentive.screen.theme') {
    const theme = chooseScreenTheme(s, 'incentive', a as Row & { id: string }, u, a.screen && selectedScreenTheme(s, a), b, now)
    applyScreenTheme(a, theme)
    audit(s, u.id, command, a.id, '选择积分大屏风格', now)
  } else if (command === 'incentive.screen.enable') {
    if (a.screen) return { id: a.id }
    a.screen = { secret: token(), mode: 'points', theme: baseTheme(s, 'incentive') }
  } else if (command === 'incentive.screen.rotate') {
    ensure(a.screen, '请先开启大屏展示', 409)
    a.screen.secret = token()
  } else ensure(false, '积分操作不存在', 404)
  a.revision++
  return { id: a.id, ...(entryIds ? { entryIds } : {}) }
}
