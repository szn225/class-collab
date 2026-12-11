const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const Module = require('node:module')
const { randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const modules = path.join(root, 'backend/node_modules')
const ts = require(path.join(modules, 'typescript'))
const { PGlite } = require(path.join(modules, '@electric-sql/pglite'))
const { NextRequest } = require(path.join(modules, 'next/server'))
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file)
const resolve = Module._resolveFilename
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.join(root, 'backend/src', name.slice(2)) : name, ...args)
}
process.env.AUTH_SECRET = 'lottery-fixture-only-'.repeat(4)
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://checkin-postgres.fixture.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-only'
const { initialState, hash } = require('../backend/src/lib/v2/model.ts')
const { POST } = require('../backend/src/app/api/v2/[...path]/route.ts')

test('independent lottery imports snapshots, charges once, draws transactionally, and switches independent screen scenes', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`)
  await db.exec(fs.readFileSync(path.join(root, 'backend/prisma/hui-v2-prepare.sql'), 'utf8'))
  const initial = initialState()
  initial.users.push(...['owner', 'manager', 'low'].map(id => ({ id, name: id, state: 'active', balance: id === 'low' ? 4 : 20, frozen: 0 })))
  for (const userId of ['owner','manager','low','platform-admin']) {
    initial.sessions.push({ hash: hash(userId), userId, admin: userId === 'platform-admin', expires: Date.now() + 3600000 })
  }
  await db.query('select hui_commit(0,$1::jsonb)', [JSON.stringify(initial)])
  const original = global.fetch
  t.after(() => { global.fetch = original })
  global.fetch = async (url, options) => {
    const command = new URL(url).pathname.split('/').at(-1)
    const body = JSON.parse(options.body)
    if (command === 'hui_read') return Response.json((await db.query('select hui_read() as value')).rows[0].value)
    assert.equal(command, 'hui_commit')
    const { rows } = await db.query('select hui_commit($1,$2::jsonb) as value', [body.expected_revision, JSON.stringify(body.next_state)])
    return Response.json(rows[0].value)
  }

  async function call(command, body = {}, bearer = 'owner') {
    const parts = command.split('.')
    const request = new NextRequest('http://localhost/api/v2/' + parts.join('/'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer },
      body: JSON.stringify({ requestId: randomUUID(), ...body })
    })
    const response = await POST(request, { params: { path: parts } })
    if (response.headers.get('content-type')?.includes('spreadsheetml')) return { status: response.status, workbook: Buffer.from(await response.arrayBuffer()) }
    return { status: response.status, ...await response.json() }
  }
  async function success(command, body, bearer) {
    const result = await call(command, body, bearer)
    assert.equal(result.status, 200, JSON.stringify(result))
    return result.data
  }

  const project = await success('checkin.create', {
    name: '签到来源', points: 0, confirmPrice: 2, names: ['林知夏', '周予安', '陈星野']
  })
  const sign = person => success('checkin.sign', { checkinId: project.id, round: 1, personId: person.id,
    strokes: [[[.1, .1], [.2, .2]]], signatureRatio: 1 })
  await sign(project.people[0])
  assert.equal((await call('lottery.create', { name: '需要新报价', confirmPrice: 3, people: [{ name: '周予安' }] })).code, 'LOTTERY_PRICE')
  const config = await success('admin.config', {}, 'platform-admin')
  await success('admin.configure', { version: config.current.version, reason: '本地抽奖联调',
    values: { lotteryCreatePoints: 3 } }, 'platform-admin')
  const source = { checkinId: project.id, round: 1, scope: 'signed' }
  assert.equal((await call('lottery.import.preview', source, 'manager')).status, 403)
  const preview = await success('lottery.import.preview', source)
  assert.deepEqual(Object.keys(preview.people[0]).sort(), ['name', 'sourcePersonId'])
  assert.equal(preview.people.length, 1)
  await sign(project.people[1])
  const awards = [{ name: '二等奖', prize: '文具', limit: 2 }, { name: '一等奖', limit: 1 }]
  const create = { name: '独立活动', confirmPrice: 3, awards, source, previewHash: preview.previewHash, requestId: randomUUID() }
  assert.equal((await call('lottery.create', create)).code, 'LOTTERY_IMPORT_CHANGED')
  create.previewHash = (await success('lottery.import.preview', source)).previewHash
  assert.equal((await call('lottery.create', { ...create, confirmPrice: 2 })).code, 'LOTTERY_PRICE')
  const [item, replay] = await Promise.all([success('lottery.create', create), success('lottery.create', create)])
  assert.equal(item.id, replay.id)
  assert.equal(item.status, 'ready')
  assert.deepEqual(item.awards.map(award => award.name), ['二等奖', '一等奖'])
  const lotteryId = item.id
  assert.equal((await call('lottery.get', { lotteryId }, 'manager')).status, 404)
  const write = (command, current, fields) => success('lottery.' + command, { lotteryId, revision: current.revision, ...fields })
  const late = await sign(project.people[2])
  assert.equal((await success('lottery.get', { lotteryId, ifRevision: item.revision })).unchanged, true)
  await success('checkin.sign.revoke', { checkinId: project.id, round: 1, recordId: late.recordId,
    revision: late.item.revision, confirm: true })
  const lotteryHost = (await success('lottery.screen.link', { lotteryId })).url.split('=')[1]
  const originalScreen = await success('lottery.screen.state', {}, lotteryHost)
  assert.equal(originalScreen.revision, item.revision)
  assert.deepEqual(originalScreen.candidates.map(person => person.name), item.people.map(person => person.name))
  await sign(project.people[2])
  const refreshedPreview = await success('lottery.import.preview', source)
  const supplemented = await write('people.import', item, { source, previewHash: refreshedPreview.previewHash })
  assert.equal(supplemented.people.length, 3)
  assert.equal((await success('lottery.get', { lotteryId, ifRevision: supplemented.revision })).unchanged, true)
  assert.equal((await call('lottery.people.add', { lotteryId, revision: supplemented.revision, people: [{ name: '林知夏' }] })).status, 400)
  const invalidSettings = { lotteryId, revision: supplemented.revision, name: '不能只改名称', awards: [] }
  assert.equal((await call('lottery.settings.save', invalidSettings)).status, 400)
  assert.equal((await success('lottery.get', { lotteryId })).name, item.name)
  const prepared = await write('settings.save', supplemented, { name: '独立活动 · 已调整', awards: [
    { name: '一等奖', limit: 2 }, { name: '二等奖', prize: '文具', limit: 1 }
  ] })
  assert.equal(prepared.name, '独立活动 · 已调整')
  assert.deepEqual(prepared.awards.map(award => award.name), ['一等奖', '二等奖'])
  const { url } = await success('lottery.screen.link', { lotteryId })
  assert.match(url, /^\/lottery-screen\.html#host=/)
  const credential = url.split('=')[1]
  assert.equal((await call('lottery.screen.state', {}, 'fake')).status, 401)
  const initialScreen = await success('lottery.screen.state', {}, credential)
  assert.equal(initialScreen.status, 'ready')
  assert.equal(initialScreen.theme, 'galaxy')
  assert.equal(initialScreen.people.length, 3)
  assert.equal((await call('lottery.screen.theme', { lotteryId, revision: prepared.revision, theme: 'purple' }, 'manager')).status, 404)
  assert.equal((await call('lottery.screen.theme', { lotteryId, revision: prepared.revision, theme: 'unknown' })).status, 400)
  const themed = await write('screen.theme', prepared, { theme: 'purple' })
  assert.equal((await success('lottery.screen.state', {}, credential)).theme, 'purple')
  assert.equal((await call('lottery.close', { lotteryId, revision: themed.revision, confirm: true })).status, 404)
  const draw = { awardId: prepared.awards[0].id, mode: 'remaining', revision: themed.revision, requestId: randomUUID() }
  const [first, repeated] = await Promise.all([success('lottery.screen.draw', draw, credential), success('lottery.screen.draw', draw, credential)])
  assert.deepEqual(first.batch, repeated.batch)
  assert.equal((await call('lottery.screen.draw', { ...draw, mode: 'one' }, credential)).status, 409)
  assert.equal((await call('lottery.delete', { lotteryId, revision: first.snapshot.revision, confirm: true })).status, 400)
  assert.equal((await call('lottery.settings.save', { ...invalidSettings, revision: first.snapshot.revision, awards })).code, 'LOTTERY_LOCKED')
  assert.equal((await call('lottery.people.remove', { lotteryId, personId: item.people[0].id, revision: first.snapshot.revision })).code, 'LOTTERY_LOCKED')
  const extended = await write('people.add', first.snapshot, { people: [{ name: '迟到成员' }] })
  assert.equal(extended.status, 'drawing')
  assert.deepEqual(extended.batches[0], first.batch)
  const continuedScreen = await success('lottery.screen.state', {}, credential)
  assert.ok(continuedScreen.candidates.some(person => person.name === '迟到成员'))
  const final = { awardId: prepared.awards[1].id, mode: 'one', revision: extended.revision }
  const results = await Promise.all([call('lottery.screen.draw', final, credential), call('lottery.screen.draw', final, credential)])
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409])
  const finished = await success('lottery.get', { lotteryId })
  assert.equal(finished.status, 'completed')
  assert.equal((await call('lottery.people.add', { lotteryId, revision: finished.revision, people: [{ name: '下一场成员' }] })).code, 'LOTTERY_LOCKED')
  assert.equal(new Set(finished.batches.flatMap(batch => batch.winners.map(winner => winner.personId))).size, 3)
  await write('screen.rotate', finished, { confirm: true })
  assert.equal((await call('lottery.screen.state', {}, credential)).status, 401)
  assert.equal((await call('lottery.export', { lotteryId }, 'manager')).status, 404)
  const workbook = await call('lottery.export', { lotteryId })
  assert.equal(workbook.status, 200)
  assert.equal(workbook.workbook.subarray(0, 2).toString(), 'PK')
  const admin = await success('admin.lotteries', { search: '独立活动', status: 'completed' }, 'platform-admin')
  assert.equal(admin.total, 1)
  assert.equal(admin.items[0].drawn, 3)
  assert.equal(admin.items[0].batches, undefined)

  await success('checkin.lottery.enable', { checkinId: project.id, confirmPrice: 3 })
  const oldCredential = (await success('checkin.lottery.link', { checkinId: project.id })).credential
  assert.equal((await call('checkin.lottery.save', { checkinId: project.id })).code, 'LOTTERY_MOVED')
  assert.equal((await call('checkin.screen.draw', {}, oldCredential)).status, 410)
  assert.equal((await call('lottery.legacy.claim', { checkinId: project.id, confirm: true })).status, 404)
  assert.equal((await success('checkin.screen.state', {}, oldCredential)).name, project.name)

  const updatedConfig = await success('admin.config', {}, 'platform-admin')
  await success('admin.configure', { version: updatedConfig.current.version, reason: '500 人压力测试',
    values: { lotteryCreatePoints: 0 } }, 'platform-admin')
  const fromCheckin = await success('checkin.create', { name: '签到自动创建', points: 0, confirmPrice: 2, names: ['郑老师','陈老师'] })
  const transfer = { checkinId: fromCheckin.id, round: 1, confirmPrice: 0, requestId: randomUUID() }
  assert.equal((await call('lottery.checkin.quote', transfer, 'manager')).status, 403)
  const quote = await success('lottery.checkin.quote', transfer)
  assert.equal(quote.count,2)
  assert.equal((await call('lottery.createFromCheckin', { ...transfer, round: 2 })).code,'LOTTERY_SOURCE_ROUND')
  const [linkedOne, linkedTwo] = await Promise.all([
    success('lottery.createFromCheckin', transfer), success('lottery.createFromCheckin', { ...transfer, requestId: randomUUID() })
  ])
  assert.equal(linkedOne.id, linkedTwo.id)
  assert.equal(linkedOne.name, fromCheckin.name)
  assert.equal(linkedOne.source.scope, 'all')
  assert.deepEqual(linkedOne.people.map(person => person.name), ['郑老师','陈老师'])
  assert.equal((await success('checkin.get',{checkinId:fromCheckin.id})).signed,0)
  assert.equal(linkedOne.status, 'ready')
  assert.equal(linkedOne.awardCount, 0)
  const beforeAdd = await success('checkin.get',{checkinId:fromCheckin.id})
  const sourceItem = await success('checkin.people.add', { checkinId: fromCheckin.id, revision: beforeAdd.revision, names: ['签到新增人员'] })
  assert.equal((await success('lottery.get', { lotteryId: linkedOne.id, ifRevision: linkedOne.revision })).unchanged, true)
  const fullSource = { checkinId: fromCheckin.id, round: 1, scope: 'all' }
  const fullPreview = await success('lottery.import.preview', fullSource)
  const linkedRoster = await success('lottery.people.import', { lotteryId: linkedOne.id,
    revision: linkedOne.revision, source: fullSource, previewHash: fullPreview.previewHash })
  const newPerson = linkedRoster.people.find(person => person.name === '签到新增人员')
  assert.ok(newPerson)
  const removed = await success('lottery.people.remove', { lotteryId: linkedOne.id, revision: linkedRoster.revision, personId: newPerson.id })
  assert.equal(removed.peopleCount, 2)
  assert.equal((await success('lottery.get', { lotteryId: linkedOne.id, ifRevision: removed.revision })).unchanged, true)
  const closedRound = await success('checkin.status',{checkinId:fromCheckin.id,revision:sourceItem.revision,ended:true})
  await success('checkin.round',{checkinId:fromCheckin.id,revision:closedRound.revision})
  const existingQuote = await success('lottery.checkin.quote',{checkinId:fromCheckin.id,round:2})
  assert.equal(existingQuote.lotteryId,linkedOne.id)
  assert.equal((await success('lottery.createFromCheckin',{...transfer,round:2,confirmPrice:999,requestId:randomUUID()})).id,linkedOne.id)
  const compatibilityQuote = await success('lottery.checkin.quote',{checkinId:project.id,round:1})
  assert.equal(compatibilityQuote.lotteryId,item.id)

  const largeRoster = Array.from({ length: 500 }, (_, index) => ({ name: '参与人 ' + (index + 1) }))
  const largeCreate = { name: '500 人活动', confirmPrice: 0, awards: [{ name: '全员奖', limit: 500 }] }
  assert.equal((await call('lottery.create', { ...largeCreate, awards: [] })).status, 400)
  assert.equal((await call('lottery.create', { ...largeCreate, people: [...largeRoster, { name: '溢出' }] })).status, 400)
  const large = await success('lottery.create', largeCreate)
  assert.equal(large.status, 'ready')
  assert.equal(large.peopleCount, 0)
  assert.equal(large.awards[0].limit, 500)
  const largeHost = (await success('lottery.screen.link', { lotteryId: large.id })).url.split('=')[1]
  const blocked = await call('lottery.screen.draw', {
    awardId: large.awards[0].id, mode: 'one', revision: large.revision
  }, largeHost)
  assert.equal(blocked.status, 409)
  assert.match(blocked.error, /参与人数不足/)
  const importPreview = await success('lottery.import.preview', source)
  const importBody = { lotteryId: large.id, revision: large.revision, source, previewHash: importPreview.previewHash }
  const imported = await success('lottery.people.import', importBody)
  assert.equal(imported.peopleCount, 3)
  assert.equal((await call('lottery.people.import', { ...importBody, revision: imported.revision, previewHash: 'stale' })).code, 'LOTTERY_IMPORT_CHANGED')
  const deduplicated = await success('lottery.people.import', { ...importBody, revision: imported.revision })
  assert.equal(deduplicated.peopleCount, 3)
  const configured = await success('lottery.people.add', {
    lotteryId: large.id, revision: deduplicated.revision, people: largeRoster.slice(3)
  })
  const largeResult = await success('lottery.screen.draw', {
    awardId: configured.awards[0].id, mode: 'remaining', revision: configured.revision
  }, largeHost)
  assert.equal(largeResult.snapshot.status, 'completed')
  assert.equal(largeResult.snapshot.people.length, 500)
  assert.ok(largeResult.snapshot.people.every(person => person.won))
  assert.equal(largeResult.snapshot.candidates.length, 0)
  assert.equal(new Set(largeResult.batch.winners.map(winner => winner.personId)).size, 500)

  const read = async () => (await db.query('select hui_read() as value')).rows[0].value
  const stored = (await read()).state
  assert.equal(stored.lotteries.length, 3)
  assert.equal(stored.ledger.filter(row => row.kind === 'lottery_create').length, 1)
  assert.equal(stored.checkins[0].lottery, undefined)
  assert.ok(!JSON.stringify(stored).includes(credential))

  const deleteBody = { lotteryId: linkedOne.id, revision: removed.revision, confirm: true, requestId: randomUUID() }
  await success('lottery.delete', deleteBody)
  const afterDelete = await read()
  const sourceCheckin = afterDelete.state.checkins.find(checkin => checkin.id === fromCheckin.id)
  assert.equal(sourceCheckin.independentLotteryId, undefined)
  const reopen = { checkinId: fromCheckin.id, round: 2 }
  assert.equal((await success('lottery.checkin.quote', reopen)).lotteryId, undefined)

  // Older deletions left the source pointing to an activity that no longer exists.
  sourceCheckin.independentLotteryId = linkedOne.id
  const repairedFixture = await db.query('select hui_commit($1,$2::jsonb) as value',
    [afterDelete.revision, JSON.stringify(afterDelete.state)])
  assert.equal(repairedFixture.rows[0].value, true)
  const pricing = await success('admin.config', {}, 'platform-admin')
  await success('admin.configure', { version: pricing.current.version, reason: '验证重建抽奖收费',
    values: { lotteryCreatePoints: 3 } }, 'platform-admin')
  const newQuote = await success('lottery.checkin.quote', reopen)
  assert.equal(newQuote.lotteryId, undefined)
  assert.equal(newQuote.price, 3)
  assert.equal((await call('lottery.createFromCheckin', { ...reopen, confirmPrice: 0 })).code, 'LOTTERY_PRICE')
  const [replacement, repeatedCreation] = await Promise.all([
    success('lottery.createFromCheckin', { ...reopen, confirmPrice: newQuote.price }),
    success('lottery.createFromCheckin', { ...reopen, confirmPrice: newQuote.price })
  ])
  assert.notEqual(replacement.id, linkedOne.id)
  assert.equal(replacement.id, repeatedCreation.id)
  await success('lottery.delete', deleteBody)
  assert.equal((await success('lottery.checkin.quote', reopen)).lotteryId, replacement.id)
  const ledger = (await read()).state.ledger
  assert.equal(ledger.filter(row => row.kind === 'lottery_create' && row.ref === replacement.id).length, 1)
})
