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

test('paid screen links, lottery rules, concurrent draw, and recovery persist through PostgreSQL CAS', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`)
  await db.exec(fs.readFileSync(path.join(root, 'backend/prisma/hui-v2-prepare.sql'), 'utf8'))
  const initial = initialState()
  initial.users.push(...['owner', 'manager', 'low'].map(id => ({ id, name: id, state: 'active', balance: id === 'low' ? 4 : 12, frozen: 0 })))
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
    return { status: response.status, ...await response.json() }
  }
  async function success(command, body, bearer) {
    const result = await call(command, body, bearer)
    assert.equal(result.status, 200, JSON.stringify(result))
    return result.data
  }

  const project = await success('checkin.create', {
    name: '教师共创工作坊', points: 0, confirmPrice: 2, names: ['林知夏', '周予安', '陈星野', '许清言']
  })
  const checkinId = project.id
  await success('checkin.join', { code: project.code }, 'manager')
  const before = await success('checkin.lottery.get', { checkinId })
  assert.equal(before.enabled, false)
  assert.equal(before.price, 3)
  assert.equal(before.balance, 10)
  assert.equal((await call('checkin.lottery.link', { checkinId })).code, 'SCREEN_NOT_ENABLED')
  assert.equal((await call('checkin.lottery.enable', { checkinId, confirmPrice: 3 }, 'manager')).status, 403)
  assert.equal((await call('checkin.lottery.enable', { checkinId, confirmPrice: 2 })).code, 'SCREEN_PRICE')
  const low = await success('checkin.create', {
    name:'余额不足', points:0, confirmPrice:2, names:['李老师']
  }, 'low')
  assert.equal((await call('checkin.lottery.enable', { checkinId:low.id, confirmPrice:3 }, 'low')).code,'SCREEN_BALANCE')
  assert.equal((await call('checkin.lottery.link', { checkinId:low.id }, 'low')).code,'SCREEN_NOT_ENABLED')
  const [enabled, repeated] = await Promise.all([1,2].map(() => success('checkin.lottery.enable', { checkinId, confirmPrice: 3 })))
  assert.equal(enabled.balance,7)
  assert.equal(repeated.balance,7)
  const link = await success('checkin.lottery.link',{checkinId})
  assert.deepEqual(await success('checkin.lottery.link',{checkinId}),link)
  assert.equal((await call('checkin.lottery.link',{checkinId},'manager')).status,403)
  const other = await success('checkin.create', {
    name:'另一个活动', points:0, confirmPrice:2, names:['王老师']
  })
  await success('checkin.lottery.enable',{checkinId:other.id,confirmPrice:3})
  const otherLink = await success('checkin.lottery.link',{checkinId:other.id})
  assert.notEqual(link.credential,otherLink.credential)
  assert.equal((await success('checkin.screen.state',{},otherLink.credential)).name,other.name)
  assert.equal((await call('checkin.screen.open', {}, '')).status,410)
  assert.equal((await call('checkin.screen.state', {}, 'fake')).status,401)
  const empty = await success('checkin.screen.state',{},link.credential)
  assert.equal(empty.name,project.name)
  assert.deepEqual(empty.awards,[])
  assert.equal(empty.display.total,4)

  const settings = { checkinId, round: 1, version: 0, awards: [{ name: '三等奖', limit: 2 }, { name: '一等奖', limit: 1 }] }
  assert.equal((await call('checkin.lottery.save', settings, 'manager')).status, 403)
  assert.equal((await call('checkin.lottery.save', { ...settings, awards: [{ name: '奖', limit: 5 }] })).status, 400)
  const config = await success('checkin.lottery.save', settings)
  assert.equal(config.awards.length,2)

  const sign = person => success('checkin.sign', { checkinId, round: 1, personId: person.id, strokes: [[[.1,.1],[.2,.2]]], signatureRatio: 1 })
  await sign(project.people[0])
  const draw = { awardId: config.awards[0].id, version: config.version, mode: 'remaining' }
  assert.equal((await call('checkin.screen.draw', draw, link.credential)).code, 'LOTTERY_INSUFFICIENT')
  await sign(project.people[1])
  await sign(project.people[2])
  const once = { ...draw, requestId: randomUUID() }
  const [first, retry] = await Promise.all([once, once].map(body => success('checkin.screen.draw', body, link.credential)))
  assert.deepEqual(first.batch, retry.batch)
  assert.equal(first.batch.winners.length, 2)
  assert.equal((await call('checkin.screen.draw', draw, link.credential)).code, 'LOTTERY_CONFLICT')
  const nextDraw = { awardId: config.awards[1].id, version: first.snapshot.version, mode: 'one' }
  const concurrent = await Promise.all([call('checkin.screen.draw', nextDraw, link.credential), call('checkin.screen.draw', nextDraw, link.credential)])
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200,409])
  const refreshed = await success('checkin.screen.state', {}, link.credential)
  assert.equal(refreshed.latest.winners.length, 1)
  assert.equal(new Set(refreshed.awards.flatMap(award => award.winners.map(w => w.personId))).size, 3)
  assert.deepEqual(Object.keys(refreshed.display.people[0]).sort(), ['name','personId','signedAt'])
  assert.equal((await call('checkin.lottery.save', { ...settings, version: refreshed.version })).code, 'LOTTERY_LOCKED')
  const admin = await success('admin.checkins', { page: 1 }, 'platform-admin')
  assert.deepEqual(admin.items.find(item=>item.id===checkinId).awards.map(award => award.drawn), [2,1])
  assert.equal(admin.items.find(item=>item.id===checkinId).awards[0].winners, undefined)

  const current = await success('checkin.get',{checkinId})
  const ended = await success('checkin.status',{checkinId,revision:current.revision,ended:true})
  await success('checkin.round',{checkinId,revision:ended.revision})
  const advanced = await success('checkin.screen.state',{},link.credential)
  assert.equal(advanced.display.round,2)
  assert.equal(advanced.display.signed,0)
  assert.equal(advanced.round,1)
  assert.equal(advanced.lotteryPeople.length,3)
  assert.equal(admin.items.find(item=>item.id===checkinId).enabled,true)
  await success('checkin.lottery.rotate',{checkinId})
  const replacement = await success('checkin.lottery.link',{checkinId})
  assert.notEqual(link.credential,replacement.credential)
  assert.equal((await call('checkin.screen.state',{},link.credential)).status,401)
  assert.equal((await success('checkin.screen.state',{},replacement.credential)).latest.winners.length,1)
  const stored = (await db.query('select hui_read() as value')).rows[0].value.state
  assert.equal(stored.checkins[0].lottery.batches.length,2)
  assert.equal(stored.ledger.filter(row=>row.kind==='checkin_screen_enable'&&row.ref===checkinId).length,1)
  assert.ok(!JSON.stringify(stored).includes(replacement.credential))
})
