const assert = require('node:assert/strict')
const fs = require('node:fs')
const test = require('node:test')
const ts = require('../backend/node_modules/typescript')

require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file)
process.env.AUTH_SECRET = 'presentation-config-fixture-'.repeat(4)

const { execute } = require('../backend/src/lib/v2/domain.ts')
const { initialState, hash } = require('../backend/src/lib/v2/model.ts')
const { executeCheckinScreen } = require('../backend/src/lib/v2/checkin-lottery.ts')
const { executeLotteryScreen } = require('../backend/src/lib/v2/lottery.ts')
const { incentiveScreen } = require('../backend/src/lib/v2/incentive.ts')

function fixture() {
  const state = initialState()
  const now = Date.now()
  let sequence = 0
  for (const name of ['admin', 'owner', 'other']) {
    state.sessions.push({ admin: name === 'admin', hash: hash(name), userId: name, expires: now + 10000 })
    if (name !== 'admin') state.users.push({ id: name, name, state: 'active', balance: 50, frozen: 0 })
  }
  const call = (who, command, body = {}) => execute(state, command, {
    requestId: 'presentation_' + (++sequence), ...body
  }, { now, sessionHash: hash(who) })
  return { state, now, call,
    publish: values => call('admin', 'admin.configure', { values, version: state.config.version, reason: '验证运营配置' }) }
}

test('home presentation can be published by admin only and stays independent of AI quote revisions', () => {
  const { state, call, publish } = fixture()
  const { entries } = call('', 'public.home.entries', { formatVersion: 2 })
  assert.equal(entries.find(entry => entry.id === 'article').visible, false)
  assert.deepEqual(entries.map(entry => entry.id), ['checkin', 'incentive', 'lottery', 'article'])
  const changed = entries.map(entry => entry.id === 'article' ? { ...entry, name: 'AI排版小助理', description: '收集和排版资料', visible: true } : entry)
  assert.throws(() => call('owner', 'admin.configure', { version: 1, values: { homeEntries: changed }, reason: '越权' }), { status: 401 })
  assert.throws(() => publish({ homeEntries: changed.slice(1) }), { status: 400 })
  publish({ homeEntries: changed })
  assert.deepEqual(call('', 'public.home.entries', { formatVersion: 2 }).entries, changed)
  assert.equal(state.config.version, 2)
  assert.equal(state.config.billingVersion, 1)
  publish({ checkinCreatePoints: 1 })
  assert.equal(state.config.billingVersion, 3)
  assert.deepEqual(call('', 'public.home.entries', { formatVersion: 2 }).entries, changed)
})

test('pre-removal entry configuration preserves all four modules and ignores legacy settings', () => {
  const { state, call, publish } = fixture()
  const defaults = call('', 'public.home.entries', { formatVersion: 2 }).entries
  const configured = defaults.map(entry => ({ ...entry, name: '自定义' + entry.name, visible: !entry.visible }))
  const removed = { id: 'grades', accountName: '成绩记录', name: '成绩助手', description: '历史配置', visible: true }
  state.config.homeEntries = [...configured, removed]
  assert.deepEqual(call('', 'public.home.entries', { formatVersion: 2 }).entries, configured)
  assert.deepEqual(call('', 'public.home.entries').entries, [...configured, { id: 'grades', visible: false }])
  assert.deepEqual(call('admin', 'admin.config').current.homeEntries, configured)
  publish({ checkinCreatePoints: 1 })
  assert.deepEqual(state.config.homeEntries, configured)
  const changed = configured.map(entry => entry.id === 'lottery' ? { ...entry, name: '现场幸运抽奖' } : entry)
  publish({ homeEntries: [removed, ...changed] })
  assert.deepEqual(state.config.homeEntries, changed)
})

test('each screen can pick a new published style; retiring it keeps all existing browser links and selected styles', () => {
  const { call, publish, state, now } = fixture()
  const themes = structuredClone(call('admin', 'admin.config').current.screenThemes)
  const theme = { id: 'marine', name: '海蓝', description: '深海色系', enabled: true, renderer: 'galaxy',
    background: '#112244', accent: '#77ccee', preview: '/screen-assets/marine.webp', points: 0 }
  for (const tool of ['checkin', 'incentive', 'lottery']) themes[tool].push(theme)
  publish({ checkinCreatePoints: 0, checkinScreenPoints: 0, incentiveCreateEnabled: true, incentiveCreatePoints: 0,
    lotteryCreateEnabled: true, lotteryCreatePoints: 0, screenThemes: themes })

  const checkin = call('owner', 'checkin.create', { name: '签到', names: ['甲'], points: 8, confirmPrice: 0 })
  const checkinId = checkin.id
  const display = call('owner', 'checkin.lottery.enable', { checkinId, confirmPrice: 0 })
  assert.ok(display.themes.some(option => option.id === theme.id))
  call('owner', 'checkin.lottery.theme', { checkinId, theme: theme.id })
  const checkinLink = call('owner', 'checkin.lottery.link', { checkinId }).credential

  const { id: projectId } = call('owner', 'incentive.create', { name: '积分', names: ['甲'], confirmPrice: 0 })
  call('owner', 'incentive.screen.configure', { projectId, revision: 1, mode: 'points' })
  assert.ok(call('owner', 'incentive.get', { projectId }).screenThemes.some(option => option.id === theme.id))
  call('owner', 'incentive.screen.theme', { projectId, revision: 2, theme: theme.id })
  const secret = call('owner', 'incentive.screen.link', { projectId }).secret

  const lottery = call('owner', 'lottery.create', { name: '抽奖', people: [{ name: '甲' }], awards: [{ name: '奖项', prize: '礼品', limit: 1 }], confirmPrice: 0 })
  const lotteryId = lottery.id
  assert.ok(lottery.themes.some(option => option.id === theme.id))
  call('owner', 'lottery.screen.theme', { lotteryId, revision: lottery.revision, theme: theme.id })
  const lotteryLink = call('owner', 'lottery.screen.link', { lotteryId }).url.split('#host=')[1]

  for (const tool of ['checkin', 'incentive', 'lottery']) themes[tool].pop()
  publish({ screenThemes: themes })
  call('owner', 'checkin.lottery.theme', { checkinId, theme: 'galaxy' })
  call('owner', 'checkin.lottery.theme', { checkinId, theme: theme.id })
  assert.deepEqual(executeCheckinScreen(state, hash(checkinLink)).screenTheme, theme)
  assert.deepEqual(incentiveScreen(state, secret).screenTheme, theme)
  assert.deepEqual(executeLotteryScreen(state, 'lottery.screen.state', {}, hash(lotteryLink), now).screenTheme, theme)
  assert.equal(state.users.find(user => user.id === 'owner').balance, 50)
})

test('hiding a tool and old disabled flags leave paid operations and account counts independent', () => {
  const { call, state, publish } = fixture()
  state.config.lotteryCreateEnabled = false
  state.config.lotteryCreatePoints = null
  const entries = call('', 'public.home.entries', { formatVersion: 2 }).entries.map(entry =>
    entry.id === 'lottery' ? { ...entry, name: '现场活动抽奖', description: '现场开奖', visible: false } : entry)
  publish({ homeEntries: entries })
  const listing = call('owner', 'lottery.list')
  assert.equal(listing.enabled, true)
  assert.equal(listing.price, 0)
  const lottery = call('owner', 'lottery.create', { name: '现场抽奖', people: [{ name: '甲' }], awards: [{ name: '奖项', limit: 1 }], confirmPrice: 0 })
  assert.ok(lottery.id)
  const article = call('owner', 'activity.create', { name: '共创' })
  const project = state.activities.find(item => item.id === article.id)
  project.finalId = 'article-final'
  project.versions.push({ id: project.finalId, status: 'final' })
  const summary = call('owner', 'account.summary')
  assert.equal(summary.lotteryCount, 1)
  assert.equal(summary.articleCount, 1)
  assert.equal(call('other', 'account.summary').lotteryCount, 0)
  assert.equal(call('other', 'account.summary').articleCount, 0)
  assert.equal(call('', 'public.home.entries').entries.find(entry => entry.id === 'lottery').visible, false)
  assert.equal(state.users[0].balance, 50)
})

test('incentive and lottery themes honor current pricing and preserve project unlocks', () => {
  const { call, publish, state } = fixture()
  const themes = structuredClone(call('admin', 'admin.config').current.screenThemes)
  for (const tool of ['incentive', 'lottery']) {
    Object.assign(themes[tool][0], { points: 100, enabled: false })
    themes[tool].push({ id: 'marine', name: '海蓝', enabled: true, renderer: 'galaxy', points: 7 })
  }
  publish({ screenThemes: themes })
  const { id: projectId } = call('owner', 'incentive.create', { name: '积分', names: ['甲'], confirmPrice: 0 })
  const { id: lotteryId } = call('owner', 'lottery.create', { name: '抽奖', awards: [{ name: '一等', limit: 1 }], confirmPrice: 0 })
  for (const [tool, id, key, basic] of [['incentive', projectId, 'projectId', 'classic'], ['lottery', lotteryId, 'lotteryId', 'galaxy']]) {
    const input = { [key]: id }
    const get = () => call('owner', tool + '.get', input)
    const choose = (theme, confirmPrice) => call('owner', tool + '.screen.theme', { ...input, revision: get().revision, theme, confirmPrice })
    const catalog = get().screenThemes ?? get().themes
    assert.equal(catalog.find(theme => theme.id === basic).points, 0)
    assert.throws(() => choose('marine', 0), { code: 'SCREEN_THEME_PRICE' })
    choose('marine', 7)
    choose(basic, 0)
    choose('marine', 0)
  }
  assert.equal(state.users.find(user => user.id === 'owner').balance, 36)
  assert.equal(state.ledger.filter(line => line.kind === 'screen_theme_unlock').length, 2)
})

test('the existing beast screen is a selectable plan, honoring prices and grandfathering existing projects', () => {
  const { call, publish, state } = fixture()
  const makeProject = name => call('owner', 'incentive.create', { name, names: ['甲'], confirmPrice: 0 }).id
  publish({ incentiveCreatePoints: 0 })
  const legacy = makeProject('旧活动')
  const fresh = makeProject('新活动')
  // Older screen links used beast mode without a theme object.
  const old = state.incentives.find(project => project.id === legacy)
  const oldLink = 'legacy'.padEnd(43, 'x')
  old.screen = { secret: oldLink }
  old.people[0].beast = 2
  const configured = structuredClone(call('admin', 'admin.config').current.screenThemes)
  const beast = configured.incentive.find(theme => theme.id === 'beast')
  Object.assign(beast, { name: '灵兽觉醒测试', points: 55 })
  publish({ screenThemes: configured })
  const get = projectId => call('owner', 'incentive.get', { projectId })
  const set = (projectId, action, fields) => call('owner', 'incentive.screen.'+action,
    {projectId,revision:get(projectId).revision,...fields})
  assert.equal(get(legacy).screenTheme,'beast')
  assert.equal(get(legacy).screenThemes.find(theme => theme.id==='beast').points,0)
  assert.equal(get(fresh).screenTheme,'classic')
  assert.throws(()=>set(fresh,'theme',{theme:'beast',confirmPrice:55}),{code:'SCREEN_THEME_BALANCE'})
  assert.throws(()=>set(fresh,'configure',{mode:'beast'}),{code:'SCREEN_THEME_PRICE'})
  assert.equal(get(fresh).screenEnabled,false)
  beast.points=5
  publish({ screenThemes: configured })
  set(fresh,'theme',{theme:'beast',confirmPrice:5})
  const link=call('owner','incentive.screen.link',{projectId:fresh}).secret
  assert.equal(incentiveScreen(state,link).mode,'beast')
  set(fresh,'theme',{theme:'classic',confirmPrice:0})
  assert.equal(incentiveScreen(state,link).mode,'points')
  set(fresh,'theme',{theme:'beast',confirmPrice:0})
  set(legacy,'theme',{theme:'classic',confirmPrice:0})
  set(legacy,'theme',{theme:'beast',confirmPrice:0})
  assert.equal(incentiveScreen(state,oldLink).people[0].beast,2)
  assert.equal(state.users.find(user=>user.id==='owner').balance,45)
  assert.equal(state.ledger.filter(line=>line.kind==='screen_theme_unlock').length,1)
})

test('new catalog entries can only refer to a renderer available to their module', () => {
  const { call,publish }=fixture()
  const screenThemes=structuredClone(call('admin','admin.config').current.screenThemes)
  screenThemes.checkin.push({id:'example',name:'示例',renderer:'not-built',enabled:true,points:5})
  assert.throws(()=>publish({screenThemes}),/已支持的大屏样式/)
})

test('check-in projects start with a free screen and debit a paid style only once', () => {
  const { call, publish, state } = fixture()
  const screenThemes=structuredClone(call('admin','admin.config').current.screenThemes)
  screenThemes.checkin.push({id:'warm',name:'暖色星空',renderer:'galaxy',enabled:true,points:4,accent:'#FFD080'})
  publish({checkinCreatePoints:0,screenThemes})
  const {id:checkinId}=call('owner','checkin.create',{name:'签到',names:['甲'],points:0,confirmPrice:0})
  const pick=(theme,confirmPrice)=>call('owner','checkin.lottery.theme',{checkinId,theme,confirmPrice})
  const current=()=>call('owner','checkin.lottery.get',{checkinId})
  assert.equal(current().screenTheme,'galaxy')
  assert.equal(current().themes[0].points,0)
  assert.throws(()=>pick('warm',3),{code:'SCREEN_THEME_PRICE'})
  assert.equal(current().screenTheme,'galaxy')
  pick('warm',4)
  pick('galaxy',0)
  pick('warm',0)
  assert.equal(state.users.find(user=>user.id==='owner').balance,46)
  assert.equal(state.ledger.filter(line=>line.kind==='screen_theme_unlock').length,1)
})

test('account labels are short and independent of homepage titles, including old configs', () => {
  const { call, state, publish } = fixture()
  const { entries } = call('', 'public.home.entries', { formatVersion: 2 })
  state.config.homeEntries = entries.map(({ accountName, ...old }) => old)
  assert.equal(call('admin', 'admin.config').current.homeEntries.find(row => row.id === 'article').accountName, '排版项目')
  const changes = call('', 'public.home.entries', { formatVersion: 2 }).entries.map(row =>
    row.id === 'article' ? { ...row, accountName: '文章协作', name: '我的团队文章共创', description: '整理团队素材', visible: true } : row)
  publish({ homeEntries: changes })
  assert.deepEqual(call('', 'public.home.entries', { formatVersion: 2 }).entries, changes)
  assert.throws(() => publish({ homeEntries: changes.map(row => row.id === 'article' ? { ...row, accountName: '超过四个字' } : row) }), { status: 400 })
})
