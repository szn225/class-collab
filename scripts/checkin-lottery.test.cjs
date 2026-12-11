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

test('free check-in screen links and attendance persist through PostgreSQL CAS after draw retirement', async t => {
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
  assert.equal((await success('checkin.get',{checkinId},'manager')).screenEnabled,false)
  assert.equal((await call('checkin.lottery.link',{checkinId},'manager')).code,'SCREEN_NOT_ENABLED')
  assert.equal(before.price, 0)
  assert.equal(before.balance, 10)
  assert.equal((await call('checkin.lottery.link', { checkinId })).code, 'SCREEN_NOT_ENABLED')
  const low = await success('checkin.create', {
    name:'余额不足', points:0, confirmPrice:2, names:['李老师']
  }, 'low')
  assert.equal((await success('checkin.lottery.enable', { checkinId:low.id, confirmPrice:3 }, 'low')).enabled,true)
  assert.ok((await success('checkin.lottery.link', { checkinId:low.id }, 'low')).credential)
  const [enabled, repeated] = await Promise.all([1,2].map(() => success('checkin.lottery.enable', { checkinId, confirmPrice: 3 })))
  assert.equal(enabled.balance,10)
  assert.equal(repeated.balance,10)
  const link = await success('checkin.lottery.link',{checkinId})
  assert.deepEqual(await success('checkin.lottery.link',{checkinId}),link)
  assert.deepEqual(await success('checkin.lottery.link',{checkinId},'manager'),link)
  assert.equal((await success('checkin.get',{checkinId},'manager')).screenEnabled,true)
  assert.equal((await call('checkin.lottery.rotate',{checkinId},'manager')).status,403)
  assert.equal((await call('checkin.lottery.link',{checkinId},'low')).status,403)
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

  assert.equal((await call('checkin.lottery.save', { checkinId })).code, 'LOTTERY_MOVED')
  assert.equal((await call('checkin.screen.draw', {}, link.credential)).status, 410)
  const person = project.people[0]
  await success('checkin.sign', { checkinId, round: 1, personId: person.id, strokes: [[[.1,.1],[.2,.2]]], signatureRatio: 1 })
  const refreshed = await success('checkin.screen.state', {}, link.credential)
  assert.equal(refreshed.display.signed,1)
  assert.deepEqual(Object.keys(refreshed.display.people[0]).sort(), ['name','personId','signedAt'])
  assert.deepEqual(refreshed.awards,[])
  const config = await success('admin.config', {}, 'platform-admin')
  const themes = config.current.screenThemes
  themes.checkin.push({ id: 'evening', name: '夜幕', enabled: true, renderer: 'galaxy', points: 4 })
  await success('admin.configure', { version: config.current.version, reason: '验证主题扣点', values: { screenThemes: themes } }, 'platform-admin')
  const unlock = { checkinId, theme: 'evening', confirmPrice: 4 }
  assert.equal((await call('checkin.lottery.theme', unlock, 'manager')).status, 403)
  assert.equal((await call('checkin.lottery.theme', { ...unlock, confirmPrice: 3 })).code, 'SCREEN_THEME_PRICE')
  assert.equal((await call('checkin.lottery.theme', { ...unlock, checkinId: low.id }, 'low')).code, 'SCREEN_THEME_BALANCE')
  await Promise.all([success('checkin.lottery.theme', unlock), success('checkin.lottery.theme', unlock)])
  assert.equal((await success('me')).balance, 4)
  assert.equal((await success('checkin.screen.state', {}, link.credential)).screenTheme.id, 'evening')
  await success('checkin.lottery.theme', { checkinId, theme: 'galaxy' })
  await success('checkin.lottery.theme', { checkinId, theme: 'evening' })
  const current = await success('checkin.get',{checkinId})
  const ended = await success('checkin.status',{checkinId,revision:current.revision,ended:true})
  await success('checkin.round',{checkinId,revision:ended.revision})
  const advanced = await success('checkin.screen.state',{},link.credential)
  assert.equal(advanced.display.round,2)
  assert.equal(advanced.display.signed,0)
  await success('checkin.lottery.rotate',{checkinId})
  const replacement = await success('checkin.lottery.link',{checkinId})
  assert.notEqual(link.credential,replacement.credential)
  assert.equal((await call('checkin.screen.state',{},link.credential)).status,401)
  assert.equal((await success('checkin.screen.state',{},replacement.credential)).display.round,2)
  const stored = (await db.query('select hui_read() as value')).rows[0].value.state
  assert.equal(stored.checkins[0].lottery,undefined)
  assert.equal(stored.ledger.filter(row=>row.kind==='checkin_screen_enable'&&row.ref===checkinId).length,0)
  assert.equal(stored.ledger.filter(row=>row.kind==='screen_theme_unlock').length,1)
  assert.deepEqual(await success('checkin.lottery.link',{checkinId},'manager'),replacement)
  const access = await success('checkin.get',{checkinId})
  await success('checkin.member.remove',{checkinId,revision:access.revision,userId:'manager'})
  assert.equal((await call('checkin.lottery.link',{checkinId},'manager')).status,403)

  assert.ok(!JSON.stringify(stored).includes(replacement.credential))
})
