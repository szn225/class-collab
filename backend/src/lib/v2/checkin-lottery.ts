import { randomInt } from 'node:crypto'
import { privateHash } from './identity'
import { audit, ensure, hash, id, record, text, type Row, type State } from './model'

import { confirmPointRule, pointRule, pointRuleDefaults } from './point-rules'

export const SCREEN_PRICE = pointRuleDefaults.checkinScreenPoints
const projectRound = (project: Row, number: number) =>
  project.rounds.find((round: Row) => round.number === number)

function linkCredential(generation: string) {
  return privateHash('checkin-screen-link-v1:' + generation)
}

function issueLink(now: number) {
  const generation = id()
  return { generation, hash: hash(linkCredential(generation)), issuedAt: now }
}

function lotteryView(project: Row) {
  const lottery = project.lottery
  const round = projectRound(project, lottery?.round ?? project.rounds.at(-1).number)
  const batches: Row[] = lottery?.batches ?? []
  const excluded = new Set(batches.flatMap(batch => batch.winners.map((winner: Row) => winner.personId)))
  const awards = (lottery?.awards ?? []).map((award: Row) => ({
    ...award,
    winners: batches.filter(batch => batch.awardId === award.id)
      .flatMap(batch => batch.winners.map((winner: Row) => ({ ...winner, drawnAt: batch.drawnAt })))
  }))
  return {
    round: round.number, signed: round.records.length, total: round.people.length,
    available: round.records.filter((record: Row) => !excluded.has(record.personId)).length,
    version: lottery?.version ?? 0, locked: batches.length > 0, awards,
    latest: batches.length ? publicBatch(batches.at(-1)!) : null
  }
}

function publicBatch(batch: Row) {
  const { id, awardId, winners, drawnAt } = batch
  return { id, awardId, winners, drawnAt }
}

function managementView(s: State, project: Row, user: Row) {
  const owner = project.ownerId === user.id
  const enabled = !!project.screenAccess
  const current = project.rounds.at(-1)
  const access = { id: project.id, name: project.name, enabled, owner, price: pointRule(s, 'checkinScreen').price,
    displayRound: current.number, displaySigned: current.records.length, displayTotal: current.people.length,
    ...(owner ? { balance: user.balance } : {}) }
  if (!enabled) return access
  return { ...access, ...lotteryView(project),
    rounds: project.rounds.map((round: Row) => ({
      number: round.number, signed: round.records.length, total: round.people.length
    }))
  }
}

export function executeLotteryManagement(s: State, project: Row, command: string, b: Row, user: Row, now: number) {
  if (command === 'checkin.lottery.get') return managementView(s, project, user)
  ensure(project.ownerId === user.id, '只有创建者可以开通和管理本活动的大屏与抽奖', 403, 'CHECKIN_FORBIDDEN')

  if (command === 'checkin.lottery.enable') {
    if (project.screenAccess) return managementView(s, project, user)
    const price = confirmPointRule(s, 'checkinScreen', b.confirmPrice, 'SCREEN_PRICE')
    ensure(user.balance >= price, '开通大屏与抽奖需要 ' + price + ' 点，当前点数不足', 409, 'SCREEN_BALANCE')
    const link = issueLink(now)
    record(s, user, -price, 0, 'checkin_screen_enable', project.id, now, '开通大屏与抽奖：' + project.name)
    project.screenAccess = { paidAt: now, ...link }
    // Retire any preview-era pairings without touching saved rules or winners.
    if (s.checkinScreens) s.checkinScreens = s.checkinScreens.filter(screen => screen.projectId !== project.id)
    audit(s, user.id, command, project.id, '开通大屏与抽奖，扣除 ' + price + ' 点', now)
    return managementView(s, project, user)
  }

  ensure(project.screenAccess, '请先开通大屏与抽奖', 403, 'SCREEN_NOT_ENABLED')
  if (command === 'checkin.lottery.link') {
    return { credential: linkCredential(project.screenAccess.generation) }
  }
  if (command === 'checkin.lottery.rotate') {
    project.screenAccess = { ...project.screenAccess, ...issueLink(now) }
    audit(s, user.id, command, project.id, '作废旧链接并生成新链接', now)
    return managementView(s, project, user)
  }

  if (command === 'checkin.lottery.save') {
    const old = project.lottery
    ensure(!old?.batches.length, '本场已开奖，抽奖规则已锁定', 409, 'LOTTERY_LOCKED')
    ensure(b.version === (old?.version ?? 0), '规则已更新，请刷新后再保存', 409, 'LOTTERY_CONFLICT')
    const round = projectRound(project, b.round)
    ensure(round, '请选择有效的签到轮次')
    ensure(Array.isArray(b.awards) && b.awards.length >= 1 && b.awards.length <= 20, '请设置 1–20 个奖项')
    const awards = b.awards.map((value: Row) => {
      ensure(value && typeof value === 'object', '奖项格式无效')
      const name = text(value.name, 30, true)
      ensure(Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= 500, '每个奖项须填写 1–500 个名额')
      return { id: id(), name, limit: value.limit }
    })
    ensure(new Set(awards.map((award: Row) => award.name)).size === awards.length, '奖项名称不能重复')
    ensure(awards.reduce((sum: number, award: Row) => sum + award.limit, 0) <= round.people.length, '奖项总名额不能超过本轮人员数')
    project.lottery = { round: round.number, version: (old?.version ?? 0) + 1, awards, batches: [] }
  } else {
    ensure(false, '接口不存在', 404)
  }
  audit(s, user.id, command, project.id, '保存抽奖规则', now)
  return managementView(s, project, user)
}

function attendance(round: Row) {
  const people = round.records.map((record: Row) => ({
    personId: record.personId, name: record.name, signedAt: record.signedAt
  })).sort((a: Row, b: Row) => a.signedAt - b.signedAt)
  return { round: round.number, signed: people.length, total: round.people.length, people }
}

function screenView(project: Row) {
  const lottery = lotteryView(project)
  const current = project.rounds.at(-1)
  const display = attendance(current)
  return { name: project.name, ...lottery, display,
    ...(lottery.round === display.round ? {} : { lotteryPeople: attendance(projectRound(project, lottery.round)).people })
  }
}

export function executeLotteryScreen(s: State, command: string, b: Row, sessionHash: string, now: number) {
  const project = s.checkins?.find(item => item.screenAccess?.hash === sessionHash)
  ensure(project && s.users.some(user => user.id === project.ownerId && user.state === 'active'),
    '大屏链接已失效，请向活动创建者获取新链接', 401, 'SCREEN_EXPIRED')
  const screen = project.screenAccess
  if (command === 'checkin.screen.state') return screenView(project)
  ensure(command === 'checkin.screen.draw', '接口不存在', 404)
  ensure(typeof b.requestId === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(b.requestId), '缺少有效操作标识')
  ensure(b.mode === 'one' || b.mode === 'remaining', '开奖方式无效')
  const lottery = project.lottery
  ensure(lottery, '请先保存抽奖设置')
  const old = lottery.batches.find((batch: Row) => batch.screenId === screen.generation && batch.requestId === b.requestId)
  if (old) {
    ensure(old.awardId === b.awardId && old.mode === b.mode && old.version === b.version, '重复请求参数不同', 409)
    return { batch: publicBatch(old), snapshot: screenView(project) }
  }
  ensure(b.version === lottery.version, '抽奖状态已更新，请确认后重试', 409, 'LOTTERY_CONFLICT')
  const award = lottery.awards.find((item: Row) => item.id === b.awardId)
  ensure(award, '奖项不存在', 404)
  const previous: Row[] = lottery.batches
  const remaining = award.limit - previous.filter(batch => batch.awardId === award.id)
    .reduce((total, batch) => total + batch.winners.length, 0)
  ensure(remaining > 0, '该奖项已抽完', 409, 'LOTTERY_FULL')
  const excluded = new Set(previous.flatMap(batch => batch.winners.map((winner: Row) => winner.personId)))
  const round = projectRound(project, lottery.round)
  const pool = round.records.filter((record: Row) => !excluded.has(record.personId))
  const count = b.mode === 'one' ? 1 : remaining
  ensure(pool.length >= count, '可抽人数不足，请逐位抽取或等待签到', 409, 'LOTTERY_INSUFFICIENT')
  const winners = Array.from({ length: count }, () => {
    const [record] = pool.splice(randomInt(pool.length), 1)
    return { personId: record.personId, name: record.name }
  })
  const batch = { id: id(), screenId: screen.generation, requestId: b.requestId, version: b.version,
    mode: b.mode, awardId: award.id, winners, drawnAt: now }
  previous.push(batch)
  lottery.version++
  audit(s, project.ownerId, command, project.id, award.name + '，抽出 ' + count + ' 人', now)
  return { batch: publicBatch(batch), snapshot: screenView(project) }
}
