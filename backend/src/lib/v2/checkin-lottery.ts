import { baseTheme, chooseScreenTheme, themeOptions } from './presentation'
import { privateHash } from './identity'
import { audit, ensure, hash, id, type Row, type State } from './model'

export const SCREEN_PRICE = 0
function linkCredential(generation: string) {
  return privateHash('checkin-screen-link-v1:' + generation)
}

function issueLink(now: number) {
  const generation = id()
  return { generation, hash: hash(linkCredential(generation)), issuedAt: now }
}

function managementView(s: State, project: Row, user: Row) {
  const owner = project.ownerId === user.id
  const enabled = !!project.screenAccess
  const current = project.rounds.at(-1)
  const selected = project.screenAccess?.theme ?? baseTheme(s, 'checkin')
  const access = { screenTheme: selected.id, themes: themeOptions(s, 'checkin', selected, project),
    purchasable: true, id: project.id, name: project.name, enabled, ready: true, owner, price: 0,
    displayRound: current.number, displaySigned: current.records.length, displayTotal: current.people.length,
    ...(owner ? { balance: user.balance } : {}) }
  // Empty award data also keeps older check-in clients read-only.
  return enabled ? { ...access, awards: [], locked: true } : access
}

export function executeLotteryManagement(s: State, project: Row, command: string, b: Row, user: Row, now: number) {
  if (command === 'checkin.lottery.get') return managementView(s, project, user)
  if (command === 'checkin.lottery.link') {
    ensure(project.screenAccess, '请先开通签到大屏', 403, 'SCREEN_NOT_ENABLED')
    return { credential: linkCredential(project.screenAccess.generation) }
  }
  if (command === 'checkin.lottery.enable') {
    if (project.screenAccess) return managementView(s, project, user)
    project.screenAccess = { ...issueLink(now), theme: baseTheme(s, 'checkin') }
    // Retire any preview-era pairings without touching saved rules or winners.
    if (s.checkinScreens) s.checkinScreens = s.checkinScreens.filter(screen => screen.projectId !== project.id)
    audit(s, user.id, command, project.id, '创建免费签到大屏链接', now)
    return managementView(s, project, user)
  }

  ensure(project.ownerId === user.id, '只有创建者可以管理签到大屏风格和链接', 403, 'CHECKIN_FORBIDDEN')
  if (command === 'checkin.lottery.theme') {
    const theme = chooseScreenTheme(s, 'checkin', project as Row & { id: string }, user, project.screenAccess?.theme, b, now)
    project.screenAccess = { ...(project.screenAccess ?? issueLink(now)), theme }
    audit(s, user.id, command, project.id, '选择签到大屏风格', now)
    return managementView(s, project, user)
  }
  if (command === 'checkin.lottery.rotate') {
    ensure(project.screenAccess, '请先生成签到大屏链接', 409, 'SCREEN_NOT_ENABLED')
    project.screenAccess = { ...project.screenAccess, ...issueLink(now) }
    audit(s, user.id, command, project.id, '作废旧链接并生成新链接', now)
    return managementView(s, project, user)
  }

  ensure(false, '接口不存在', 404)
}

function attendance(round: Row) {
  const people = round.records.map((record: Row) => ({
    personId: record.personId, name: record.name, signedAt: record.signedAt
  })).sort((a: Row, b: Row) => a.signedAt - b.signedAt)
  return { round: round.number, signed: people.length, total: round.people.length, people }
}

export function executeCheckinScreen(s: State, sessionHash: string) {
  const project = s.checkins?.find(item => item.screenAccess?.hash === sessionHash)
  ensure(project && s.users.some(user => user.id === project.ownerId && user.state === 'active'),
    '大屏链接已失效，请向活动创建者获取新链接', 401, 'SCREEN_EXPIRED')
  const display = attendance(project.rounds.at(-1))
  return { name: project.name, ...(project.screenAccess.theme ? { screenTheme: project.screenAccess.theme } : {}), round: display.round, signed: display.signed, total: display.total,
    available: 0, version: project.lottery?.version ?? 0, locked: true, awards: [], latest: null, display }
}
