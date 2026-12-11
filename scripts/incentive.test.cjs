const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('../backend/node_modules/typescript')
const { inflateRawSync } = require('node:zlib')
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, f)

const { execute } = require('../backend/src/lib/v2/domain.ts')
const { initialState, hash } = require('../backend/src/lib/v2/model.ts')
const { transaction } = require('../backend/src/lib/v2/store.ts')
const { incentiveExport, incentiveScreen } = require('../backend/src/lib/v2/incentive.ts')
const { incentiveXlsx } = require('../backend/src/lib/v2/incentive-xlsx.ts')
const now = Date.UTC(2026, 10, 30)
let sequence = 0

function fixture() {
  const s = initialState()
  for (const name of ['owner', 'manager', 'visitor']) {
    execute(s, 'auth.login', {}, { now, identity: name, sessionToken: name, source: name })
    call(s, name, 'profile.update', { name })
  }
  return s
}
function call(s, user, command, body) {
  return execute(s, command, { requestId: 'incentive_test_' + ++sequence, ...body }, { now, sessionHash: hash(user) })
}
const own = (s, command, body) => call(s, 'owner', command, body)
const configure = (s, points) => {
  s.config.incentiveCreatePoints = points
  s.config.incentiveCreateEnabled = true
}
const get = (s, projectId) => own(s, 'incentive.get', { projectId })
const update = (s, projectId, action, fields) =>
  own(s, 'incentive.' + action, { projectId, revision: get(s, projectId).revision, ...fields })

test('creation loads check-ins on demand and shows a retryable success page before score management', async () => {
  let page, finishHome, finishImport, copied, failFirstDetail = true
  const requests = []
  vm.runInNewContext(fs.readFileSync(require.resolve('../miniprogram/packages/incentive/pages/manager/index.js'), 'utf8'), {
    Page: definition => { page = definition },
    wx: {
      pageScrollTo() {},
      showModal: options => options.success({ confirm: true }),
      setClipboardData: options => { copied = options.data }
    },
    require: name => name.endsWith('/points-support') ? require('../miniprogram/utils/points-support') : ({
      requestId: () => 'create_from_form',
      call(command, fields) {
        requests.push(command)
        if (command === 'incentive.list' && !fields) {
          return new Promise(resolve => { finishHome = resolve })
        }
        if (command === 'incentive.checkins') return new Promise(resolve => { finishImport = resolve })
        if (command === 'checkin.get') {
          assert.equal(fields.rosterOnly, true)
          return { name: '周末签到', owner: true, names: ['甲', '乙'] }
        }
        if (command === 'incentive.list' && fields.metaOnly) return { enabled: true, price: 0, balance: 0, name: '老师' }
        if (command === 'incentive.create') {
          assert.equal(fields.checkinId, 'checkin')
          return { id: 'activity' }
        }
        if (command === 'incentive.get') {
          if (failFirstDetail) {
            failFirstDetail = false
            throw new Error('暂时无法读取密码')
          }
          return {
            id: fields.projectId, name: '周末积分', code: '654321',
            people: [{ id: 'person', name: '甲', score: 0 }], recordPeople: []
          }
        }
        throw new Error('意外的请求：' + command)
      }
    }),
    setTimeout: () => 1,
    clearTimeout() {}
  })
  page.setData = patch => Object.assign(page.data, patch)
  page.onLoad()
  page.session = 'owner'
  page.visible = true
  const home = page.refresh()
  const createAction = { currentTarget: { dataset: { screen: 'create' } } }
  page.go(createAction)
  assert.equal(page.data.screen, 'create')
  assert.equal(page.data.busy, false)
  assert.deepEqual(requests, ['incentive.list'])
  finishHome({ items: [] })
  await home

  const importLoad = page.openCheckinImport()
  assert.equal(page.data.importLoading, true)
  assert.equal(page.data.busy, false)
  page.setData({ name: '周末积分' })
  finishImport([{ id: 'checkin', name: '周末签到', count: 2 }])
  await importLoad
  assert.equal(page.data.importOpen, true)
  await page.confirmCheckinImport()
  assert.equal(page.data.selectedCheckin.roster, '甲\n乙')
  assert.equal(page.data.name, '周末积分')
  await page.create()
  assert.equal(page.data.screen, 'created')
  assert.equal(page.data.item, null)
  assert.match(page.data.error, /读取密码/)
  await page.retryCreated()
  assert.equal(page.data.screen, 'created')
  assert.equal(page.data.item.code, '654321')
  assert.equal(requests.filter(command => command === 'incentive.create').length, 1)
  page.copyCode()
  assert.equal(copied, '654321')
  page.go({ currentTarget: { dataset: { screen: 'score' } } })
  assert.equal(page.data.screen, 'score')
  assert.equal(page.data.people.length, 1)

  page.transition('create')
  const stale = page.openCheckinImport()
  page.transition('home')
  page.go(createAction)
  finishImport([{ id: 'old', name: '上一页的签到', count: 1 }])
  await stale
  assert.equal(page.data.importOpen, false)
  assert.equal(page.data.checkins.length, 0)
})

test('lightweight reads preserve access checks and fresh reads return full data', () => {
  const s = fixture()
  configure(s, 3)
  const checkin = own(s, 'checkin.create', { name: '签到', names: ['甲'], points: 0, confirmPrice: 2 })
  const project = own(s, 'incentive.create', { name: '积分', names: ['甲'], confirmPrice: 3 })
  const { items, ...meta } = own(s, 'incentive.list', {})
  assert.equal(items.length, 1)
  assert.deepEqual(own(s, 'incentive.list', { metaOnly: true }), meta)
  assert.deepEqual(own(s, 'checkin.get', { checkinId: checkin.id, rosterOnly: true }), { name: '签到', owner: true, names: ['甲'] })
  call(s, 'manager', 'checkin.join', { code: checkin.code })
  assert.throws(() => call(s, 'manager', 'checkin.get', { checkinId: checkin.id, rosterOnly: true }), { status: 403 })
  const detailRead = { projectId: project.id, ifRevision: 1 }
  assert.deepEqual(own(s, 'incentive.get', detailRead), { revision: 1, unchanged: true })
  assert.throws(() => call(s, 'visitor', 'incentive.get', detailRead), { status: 403 })
  update(s, project.id, 'rename', { name: '新主题' })
  assert.equal(own(s, 'incentive.get', detailRead).name, '新主题')
})

test('record pages preserve newest-first order and the extra match determines whether more are available', () => {
  const s = fixture()
  configure(s, 0)
  const { id } = own(s, 'incentive.create', { name: '积分', names: ['甲', '乙'], confirmPrice: 0 })
  const [first, second] = get(s, id).people
  for (let index = 0; index < 51; index++) {
    update(s, id, 'score', { personIds: [first.id], delta: index + 1 })
  }
  update(s, id, 'score', { personIds: [second.id], delta: 1 })
  const filters = { projectId: id, source: 'add', personId: first.id, from: now, to: now + 1 }
  const page = own(s, 'incentive.records', filters)
  assert.deepEqual(page.items.map(item => item.delta), Array.from({ length: 50 }, (_, index) => 51 - index))
  assert.equal(page.more, true)
  const rest = own(s, 'incentive.records', { ...filters, offset: 50 })
  assert.deepEqual(rest.items.map(item => item.delta), [1])
  assert.equal(rest.more, false)
  assert.deepEqual(own(s, 'incentive.records', { ...filters, to: now }), { items: [], more: false })
})

test('creation validates price and CAS retries charge only once', async () => {
  const seed = fixture()
  const body = { name: '积分活动', names: ['甲'], confirmPrice: 3, requestId: 'stable_create_request' }
  assert.throws(() => own(seed, 'incentive.create', body), { code: 'INCENTIVE_PRICE' })
  configure(seed, 4)
  assert.throws(() => own(seed, 'incentive.create', body), { code: 'INCENTIVE_PRICE' })
  assert.equal(seed.users[0].balance, 12)
  let snapshot = { revision: 0, state: seed }
  const store = {
    read: async () => structuredClone(snapshot),
    cas: async (revision, state) => {
      if (revision !== snapshot.revision) return false
      snapshot = { revision: revision + 1, state: structuredClone(state) }
      return true
    }
  }
  const create = () => transaction(s => own(s, 'incentive.create', { ...body, confirmPrice: 4 }), store)
  const [first, second] = await Promise.all([create(), create()])
  assert.equal(first.id, second.id)
  assert.equal(snapshot.state.users[0].balance, 8)
  assert.equal(snapshot.state.incentives.length, 1)
  assert.equal(own(snapshot.state, 'incentive.list').items[0].lastRecordAt, null)
  assert.equal(snapshot.state.ledger.filter(e => e.kind === 'incentive_create').length, 1)
})

test('creating with a manual roster stores members and charges once, and only owned check-ins are offered for import', () => {
  const s = fixture()
  configure(s, 3)
  const checkin = own(s, 'checkin.create', { name: '签到名单', names: ['甲', '乙'], points: 10, confirmPrice: 2 })
  call(s, 'manager', 'checkin.join', { code: checkin.code })
  assert.deepEqual(own(s, 'incentive.checkins').map(x => [x.id, x.count]), [[checkin.id, 2]])
  assert.deepEqual(call(s, 'manager', 'incentive.checkins'), [])
  const form = { name: '阅读积分', confirmPrice: 3, requestId: 'create_with_people' }
  assert.throws(() => own(s, 'incentive.create', form), /填写成员名单或导入/)
  assert.throws(() => own(s, 'incentive.create', { ...form, names: ['甲', ' 甲 '] }), /重名/)
  assert.throws(() => own(s, 'incentive.create', { ...form, checkinId: checkin.id, names: ['甲'] }), /只能选择一种/)
  assert.throws(() => own(s, 'incentive.create', { ...form, names: [] }), /填写 1 至 500/)
  assert.equal(s.users[0].balance, 10)
  const manual = { ...form, names: ['甲', '甲（行政部）'] }
  const { id } = own(s, 'incentive.create', manual)
  assert.equal(own(s, 'incentive.create', manual).id, id)
  assert.deepEqual(get(s, id).people.map(p => p.name), manual.names)
  assert.equal(s.users[0].balance, 7)
})

test('deduction can go negative without stunting growth, and score adjustments preserve ledger history', () => {
  const s = fixture()
  configure(s, 0)
  const projectId = own(s, 'incentive.create', { name: '积分活动', confirmPrice: 0, names: ['乙'] }).id
  update(s, projectId, 'screen.configure', { mode: 'beast' })
  update(s, projectId, 'people.add', { names: ['甲'] })
  assert.throws(() => update(s, projectId, 'people.add', { names: ['甲', '丙'] }), /重名/)
  const personIds = get(s, projectId).people.map(p => p.id)
  assert.throws(() => update(s, projectId, 'people.edit', { personId: personIds[0], name: '甲' }), /重名/)
  const credit = update(s, projectId, 'score', { personIds, delta: 30, reason: '参与活动' })
  update(s, projectId, 'score', { personIds: [personIds[0]], delta: -50 })
  assert.equal(own(s, 'incentive.list').items[0].lastRecordAt, now)
  assert.deepEqual(get(s, projectId).people.map(p => [p.name, p.score, p.stage]), [['乙', -20, 2], ['甲', 30, 2]])
  assert.throws(() => update(s, projectId, 'reverse', { entryIds: credit.entryIds }), { status: 404 })
  update(s, projectId, 'score', { personIds: [personIds[0]], delta: 50, reason: '修正分值' })
  assert.deepEqual(get(s, projectId).people.map(p => [p.earned, p.deducted, p.score, p.stage]), [[80, 50, 30, 3], [30, 0, 30, 2]])
  update(s, projectId, 'people.remove', { personId: personIds[0] })
  const ledger = own(s, 'incentive.records', { projectId, personId: personIds[0] }).items
  assert.equal(ledger.length, 3)
  assert.deepEqual(ledger.map(e => e.source).sort(), ['add', 'add', 'deduct'])
})

test('check-in association uses stable identities, ignores retired activity status, and honors unlink and revocation', () => {
  const s = fixture()
  configure(s, 0)
  const c = own(s, 'checkin.create', { name: '签到', names: ['预签到', '已同步', '旧活动签到', '待删除'], points: 10, confirmPrice: 2 })
  const info = () => own(s, 'checkin.get', { checkinId: c.id })
  const admin = (action, body) => own(s, action, { checkinId: c.id, revision: info().revision, ...body })
  const sign = (person, requestId) => own(s, 'checkin.sign', {
    requestId, checkinId: c.id, round: info().round, personId: c.people[person].id,
    strokes: [[[.1, .2], [.3, .7]]], signatureRatio: 1
  })
  sign(0, 'before_link_sign')
  const projectId = own(s, 'incentive.create', { name: '关联', confirmPrice: 0, checkinId: c.id }).id
  assert.equal(get(s, projectId).people[0].score, 10)
  const signed = sign(1, 'once_linked_sign')
  assert.equal(sign(1, 'once_linked_sign').recordId, signed.recordId)
  assert.equal(get(s, projectId).people[1].score, 10)
  const id = get(s, projectId).people[1].id
  admin('checkin.people.edit', { personId: c.people[1].id, name: '改名', note: '备注' })
  assert.equal(get(s, projectId).people[1].id, id)
  assert.equal(get(s, projectId).people[1].name, '改名')
  admin('checkin.people.add', { names: ['新增'] })
  admin('checkin.people.remove', { personId: c.people[3].id })
  assert.deepEqual(get(s, projectId).people.map(p => p.name), ['预签到', '改名', '旧活动签到', '新增'])
  s.incentives[0].ended = true
  sign(2, 'legacy_linked_sign')
  const legacyPerson = get(s, projectId).people[2]
  assert.equal(legacyPerson.score, 10)
  update(s, projectId, 'score', { personIds: [legacyPerson.id], delta: 3 })
  assert.equal(get(s, projectId).people[2].score, 13)
  admin('checkin.sign.revoke', { round: 1, recordId: signed.recordId, confirm: true })
  assert.equal(get(s, projectId).people[1].score, 0)
  sign(1, 'new_linked_sign')
  assert.equal(get(s, projectId).people[1].score, 10)
  update(s, projectId, 'unlink')
  admin('checkin.status', { ended: true })
  admin('checkin.round')
  sign(1, 'after_unlink_sign')
  assert.equal(get(s, projectId).people[1].score, 10)
  update(s, projectId, 'link', { checkinId: c.id })
  assert.equal(get(s, projectId).people[1].score, 20)
  assert.equal(own(s, 'incentive.records', { projectId, source: 'checkin' }).items.filter(e => !e.voidedBy).length, 4)
})

test('deleting or unlinking a check-in preserves pending historical points without duplicating existing entries', () => {
  for (const action of ['checkin.delete', 'incentive.unlink']) {
    const s = fixture()
    const checkin = own(s, 'checkin.create', { name: '历史签到', names: ['待补录', '已入账'], points: 10, confirmPrice: 2 })
    const sign = person => own(s, 'checkin.sign', {
      checkinId: checkin.id, round: 1, personId: person.id,
      strokes: [[[.1, .2], [.3, .7]]], signatureRatio: 1
    })
    const missing = sign(checkin.people[0])
    const projectId = own(s, 'incentive.create', { name: '旧关联', confirmPrice: 0, checkinId: checkin.id }).id
    const existing = sign(checkin.people[1])
    const activity = s.incentives[0]
    // Simulate a project linked before automatic historical backfill existed.
    delete activity.checkinHistorySynced
    activity.entries = activity.entries.filter(entry => entry.checkinRecord !== missing.recordId)

    const requestId = 'detach_history_' + action.replace('.', '_')
    const body = action === 'checkin.delete'
      ? { checkinId: checkin.id, revision: existing.item.revision, confirmDelete: true, requestId }
      : { projectId, revision: activity.revision, requestId }
    own(s, action, body)
    own(s, action, body)

    const result = get(s, projectId)
    assert.equal(result.checkinId, null, action)
    assert.deepEqual(result.people.map(person => person.score), [10, 10], action)
    assert.deepEqual(activity.entries.map(entry => entry.checkinRecord), [missing.recordId, existing.recordId], action)
  }
})

test('the default points screen preserves balances and legacy links and do not expose beasts in points mode', () => {
  const s = fixture()
  configure(s, 0)
  const id = own(s, 'incentive.create', { name: '成人活动', confirmPrice: 0, names: ['甲'] }).id
  let activity = get(s, id)
  assert.equal(activity.screenMode, 'off')
  assert.equal(s.incentives[0].people[0].beast, null)
  assert.equal(activity.screenReady, true)
  assert.equal(own(s, 'incentive.screen.enable', { projectId: id }).id, id)
  const personId = activity.people[0].id
  update(s, id, 'score', { personIds: [personId], delta: 30 })
  update(s, id, 'screen.configure', { mode: 'points' })
  const { secret } = own(s, 'incentive.screen.link', { projectId: id })
  assert.equal(incentiveScreen(s, secret).mode, 'points')
  assert.deepEqual(incentiveScreen(s, secret).people[0], { id: personId, name: '甲', score: 30, earned: 30 })
  assert.equal(s.incentives[0].people[0].beast, null)
  const managerBody = { projectId: id, revision: get(s, id).revision, mode: 'beast' }
  call(s, 'manager', 'incentive.join', { code: get(s, id).code })
  assert.throws(() => call(s, 'manager', 'incentive.screen.configure', managerBody), { code: 'INCENTIVE_FORBIDDEN' })
  update(s, id, 'screen.configure', { mode: 'beast' })
  activity = get(s, id)
  assert.equal(activity.people[0].score, 30)
  assert.equal(activity.people[0].stage, 2)
  update(s, id, 'people.edit', { personId, beast: 4 })
  assert.equal(incentiveScreen(s, secret).people[0].beast, 4)
  delete s.incentives[0].screen.mode
  assert.equal(incentiveScreen(s, secret).mode, 'beast')
  update(s, id, 'screen.configure', { mode: 'off' })
  assert.equal(get(s, id).people[0].score, 30)
  assert.equal(get(s, id).people[0].beast, null)
  assert.throws(() => incentiveScreen(s, secret), { status: 404 })
  update(s, id, 'screen.configure', { mode: 'beast' })
  assert.equal(get(s, id).people[0].beast, 4)
})

test('managers lose access after password rotation; screen displays full names and links are revocable; workbook has two typed sheets', () => {
  const s = fixture()
  configure(s, 0)
  const projectId = own(s, 'incentive.create', { name: '积分活动', confirmPrice: 0, names: ['甲<&'] }).id
  const share = get(s, projectId).code
  call(s, 'manager', 'incentive.join', { code: share })
  assert.equal(own(s, 'account.summary').incentiveCount, 1)
  assert.equal(call(s, 'manager', 'account.summary').incentiveCount, 1)
  assert.equal(call(s, 'visitor', 'account.summary').incentiveCount, 0)
  assert.throws(() => call(s, 'visitor', 'incentive.get', { projectId }), { code: 'INCENTIVE_FORBIDDEN' })
  const personIds = [get(s, projectId).people[0].id]
  const command = { projectId, personIds, delta: 10, reason: '=SUM(1,2)', requestId: 'manager_stable_score' }
  call(s, 'manager', 'incentive.score', command)
  update(s, projectId, 'screen.configure', { mode: 'beast' })
  const { secret } = call(s, 'manager', 'incentive.screen.link', { projectId })
  s.incentives[0].screen.masked = true
  assert.equal(incentiveScreen(s, secret).people[0].name, '甲<&')
  update(s, projectId, 'screen.rotate')
  assert.throws(() => incentiveScreen(s, secret), { status: 404 })
  update(s, projectId, 'code.rotate')
  assert.equal(call(s, 'manager', 'account.summary').incentiveCount, 0)
  assert.throws(() => call(s, 'manager', 'incentive.score', command), { code: 'INCENTIVE_FORBIDDEN' })
  const { people, entries } = incentiveExport(s, projectId, s.users[0])
  const zip = incentiveXlsx(people, entries), files = {}
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const bytes = zip.readUInt32LE(at + 18), length = zip.readUInt16LE(at + 26)
    const name = zip.toString('utf8', at + 30, at + 30 + length), start = at + 30 + length
    files[name] = inflateRawSync(zip.subarray(start, start + bytes)).toString()
    at = start + bytes
  }
  assert.match(files['xl/workbook.xml'], /积分汇总.*积分明细/)
  assert.match(files['xl/worksheets/sheet1.xml'], /甲&lt;&amp;/)
  assert.match(files['xl/worksheets/sheet1.xml'], /姓名.*累计获得.*累计扣减.*当前积分/)
  assert.doesNotMatch(files['xl/worksheets/sheet1.xml'], /灵兽|成长阶段|青龙|白虎|朱雀|玄武|九尾狐/)
  assert.match(files['xl/worksheets/sheet2.xml'], /<c><v>10<\/v><\/c>/)
  assert.match(files['xl/worksheets/sheet2.xml'], /<c t="inlineStr"><is><t xml:space="preserve">=SUM\(1,2\)/)
})
