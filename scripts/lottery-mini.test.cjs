const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const source = path.join(__dirname, '../miniprogram/packages/lottery/pages/manager/index.js')
const checkin = { id: 'checkin-1', name: '教师交流会', rounds: [{ number: 1 }, { number: 2 }] }
const item = {
  id: 'lottery-1', name: '现场抽奖', revision: 1, status: 'ready', locked: false,
  peopleCount: 2, drawn: 0, totalPrizes: 0, awardCount: 0, people: [], awards: [], batches: []
}
function setup(options, transport = {}) {
  const requests = [], clipboard = []
  const app = { globalData: { sessionToken: 'test-session', baseUrl: 'https://example.invalid' } }
  let page, sequence = 0
  const record = {...item}
  vm.runInNewContext(fs.readFileSync(source, 'utf8'), {
    Page(definition) {
      page = { ...definition, data: structuredClone(definition.data), setData(fields) {
        for (const [key, value] of Object.entries(fields)) {
          const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
          const last = parts.pop()
          parts.reduce((object, property) => object[property], this.data)[last] = structuredClone(value)
        }
      } }
    },
    require(name) {
      if (name.endsWith('/points-support')) return require('../miniprogram/utils/points-support')
      if (name.endsWith('/screen-theme')) return require('../miniprogram/utils/screen-theme')
      return {
        peek: command => command === 'lottery.list' && transport.cached ? { value: transport.cached } : undefined,
        requestId: () => 'test-operation-' + ++sequence, async call(command, body) {
          requests.push({ command, body })
          if (transport[command]) return transport[command](body)
          if (command === 'lottery.list') return { enabled: true, price: 0, balance: 10, items: [item] }
          if (command === 'lottery.checkins') return { items: [checkin] }
          if (command === 'lottery.import.preview') return {
            name: checkin.name, signed: 2, total: 3, previewHash: 'snapshot-of-round-' + body.round,
            people: [{ sourcePersonId: 'source-1', name: '林老师' }, { sourcePersonId: 'source-2', name: '周老师' }]
          }
          if (command === 'lottery.screen.link') return { url: '/lottery-screen.html#host=preview' }
          if (command === 'lottery.screen.theme') return { ...record, revision: ++record.revision, theme: body.theme }
          if (command === 'lottery.people.add' || command === 'lottery.people.import') return { ...record, revision: ++record.revision, peopleCount: 3 }
          if (command === 'lottery.create') {
            record.peopleCount = body.source ? 2 : body.people.length
            record.awards = body.awards
            return record
          }
          if (command === 'lottery.settings.save') return { ...record, revision: ++record.revision, name: body.name, awards: body.awards }
          if (command === 'lottery.get') return record
          throw new Error('Unexpected request ' + command)
        }
      }
    },
    getApp: () => app,
    wx: { pageScrollTo() {}, navigateBack() { app.wentBack = true }, setClipboardData: ({data}) => clipboard.push(data),
      showActionSheet(options) { app.menu = options }, showToast() {} },
    setTimeout: () => 1,
    clearTimeout() {}
  })
  page.onLoad(options)
  page.visible = true
  page.session = app.globalData.sessionToken
  page.setData({ loggedIn: true })
  return { page, requests, clipboard, app }
}
const data = fields => ({ currentTarget: { dataset: fields } })
const input = value => ({ detail: { value } })
const awardName = (page, index, name) => page.awardField({ ...data({ index, field: 'name' }), ...input(name) })

test('manual create opens immediately and canceled import preserves typed names', async () => {
  const { page, requests } = setup()
  await page.refresh()
  page.startCreate()
  assert.equal(page.data.rosterPlaceholder, '每行一人姓名，重名请备注，例如：\n张晓\n李悦\n王晨\n张晓（行政部）')
  assert.equal(page.data.view, 'create')
  assert.equal(requests.some(request => request.command === 'lottery.checkins'), false)
  page.peopleInput(input('陈老师'))
  await page.openImport()
  assert.equal(page.data.importOpen, true)
  assert.equal(page.data.preview.people.length, 2)
  page.back()
  assert.equal(page.data.view, 'create')
  assert.equal(page.data.importOpen, false)
  assert.equal(page.data.imported, null)
  assert.equal(page.data.peopleText, '陈老师')
  page.field({ ...data({ field: 'name' }), ...input('现场抽奖') })
  awardName(page, 0, '一等奖')
  await page.create()
  assert.equal(page.data.view, 'manage')
  assert.equal(requests.at(-1).body.people[0].name, '陈老师')
})

test('check-in shortcut preselects its round, confirm commits the snapshot, and tools return to management', async () => {
  const { page, requests, clipboard } = setup({ checkinId: checkin.id, round: '1' })
  await page.refresh()
  await page.startCreate()
  assert.equal(page.data.importOpen, true)
  assert.equal(page.data.preview.source.round, 1)
  page.confirmImport()
  assert.equal(page.data.imported.names, '林老师、周老师')
  page.field({ ...data({ field: 'name' }), ...input('现场抽奖') })
  awardName(page, 0, '一等奖')
  await page.create()
  assert.equal(requests.at(-1).body.previewHash, 'snapshot-of-round-1')
  assert.equal(page.data.view, 'manage')
  page.goto(data({ view: 'people' }))
  page.addPerson()
  page.batchEditor()
  assert.equal(page.data.editor.type, 'batch')
  page.field({ ...data({ field: 'editor.roster' }), ...input('许老师｜三年级') })
  await page.savePerson()
  assert.equal(requests.at(-1).body.people[0].note, '三年级')
  assert.equal(page.data.editor, null)
  await page.back()
  assert.equal(page.data.view, 'manage')
  page.goto(data({ view: 'screen' }))
  await page.selectTheme(data({ theme: 'purple' }))
  assert.equal(page.data.item.theme, 'purple')
  await page.copyScreen()
  assert.equal(clipboard[0], 'https://example.invalid/lottery-screen.html#host=preview')
})

test('awards are required and ordered at creation, while names can be imported later from management', async () => {
  const { page, requests, app } = setup()
  await page.refresh()
  page.startCreate()
  page.field({ ...data({ field: 'name' }), ...input('现场抽奖') })
  await page.create()
  assert.match(page.data.error, /填写第 1 个奖项/)
  assert.equal(requests.at(-1).command, 'lottery.list')
  awardName(page, 0, '一等奖')
  page.addAward()
  awardName(page, 1, '二等奖')
  page.awardMenu(data({ index: 1 }))
  app.menu.success({ tapIndex: 0 })
  await page.create()
  const create = requests.at(-1).body
  assert.equal(create.people.length, 0)
  assert.deepEqual(Array.from(create.awards, award => award.name), ['二等奖', '一等奖'])
  assert.equal(page.data.view, 'manage')
  page.supplementRoster()
  assert.equal(page.data.view, 'people')
  assert.equal(page.data.item.peopleCount, 0)
  assert.equal(page.data.editor, null)
  await page.openImport()
  await page.confirmImport()
  assert.equal(requests.at(-1).command, 'lottery.people.import')
  assert.equal(requests.at(-1).body.previewHash, 'snapshot-of-round-2')
  assert.equal(page.data.importOpen, false)
  await page.back()
  page.applyItem({ ...item, peopleCount: 3, drawn: 1, locked: true, status: 'drawing' })
  page.supplementRoster()
  assert.equal(page.data.editor.type, 'add')
  page.batchEditor()
  assert.equal(page.data.editor.type, 'batch')
})

test('settings save the name and ordered awards together after a roster-only update', async () => {
  const { page, requests } = setup({ lotteryId: item.id })
  await page.refresh()
  page.goto(data({ view: 'settings' }))
  page.field({ ...data({ field: 'name' }), ...input('调整后的抽奖') })
  awardName(page, 0, '一等奖')
  page.applyItem({ ...item, revision: 2, peopleCount: 3 })
  await page.saveSettings()
  assert.equal(requests.at(-1).command, 'lottery.settings.save')
  assert.equal(requests.at(-1).body.name, '调整后的抽奖')
  assert.equal(requests.at(-1).body.awards[0].name, '一等奖')
  assert.equal(requests.at(-1).body.revision, 2)
  assert.equal(page.data.view, 'manage')
})

test('a transferred activity opens directly into management and returns to check-in', async () => {
  const { page, requests, app } = setup({ lotteryId: item.id })
  await page.refresh()
  assert.equal(page.data.view, 'manage')
  assert.equal(page.data.item.id, item.id)
  assert.deepEqual(requests.map(request => request.command), ['lottery.get'])
  page.back()
  assert.equal(app.wentBack, true)
})

test('slow list and detail requests do not delay navigation or lock the current view', async () => {
  let resolveList, resolveDetail
  const first = { ...item, peopleCount: 500 }
  const listing = { enabled: true, price: 0, balance: 10, items: [first] }
  const full = { ...first, people: Array.from({ length: 500 }, (_, index) => ({
    id: 'person-' + index, name: '人员 ' + (index + 1), note: ''
  })) }
  const { page, requests } = setup(undefined, {
    cached: listing,
    'lottery.list': () => new Promise(resolve => { resolveList = resolve }),
    'lottery.get': () => new Promise(resolve => { resolveDetail = resolve })
  })
  const refresh = page.refresh()
  assert.equal(page.data.visibleItems.length, 1)
  assert.equal(page.data.busy, false)
  const opening = page.open(data({ id: first.id }))
  assert.equal(page.data.view, 'manage')
  assert.equal(page.data.item.peopleCount, 500)
  assert.equal(page.data.detailReady, false)
  page.goto(data({ view: 'people' }))
  assert.equal(page.data.view, 'people')
  resolveDetail(full)
  await opening
  assert.equal(page.data.detailReady, true)
  assert.equal(page.data.item.people, undefined)
  assert.equal(page.data.shownPeople.length, 50)
  assert.equal(page.data.moreRows, true)
  page.showMoreRows()
  assert.equal(page.data.shownPeople.length, 100)
  page.search(input('人员 500'))
  assert.equal(page.data.shownPeople[0].id, 'person-499')
  assert.equal(page.data.moreRows, false)
  page.back()
  assert.equal(page.data.view, 'manage')
  assert.equal(requests.filter(r => r.command === 'lottery.get').length, 1)
  resolveList(listing)
  await refresh
  assert.equal(page.data.view, 'manage')
})

test('a cold list permits drafting and ignores an activity response after leaving it', async () => {
  let finishList, finishDetail
  const listing = { enabled: true, price: 0, balance: 10, items: [item] }
  const { page, requests } = setup(undefined, {
    'lottery.list': () => new Promise(resolve => { finishList = resolve }),
    'lottery.get': () => new Promise(resolve => { finishDetail = resolve })
  })
  const cold = page.refresh()
  page.startCreate()
  page.field({ ...data({ field: 'name' }), ...input('提前填写') })
  assert.equal(page.data.view, 'create')
  assert.equal(page.data.loaded, false)
  assert.equal(requests.length, 1)
  finishList(listing)
  await cold
  assert.equal(page.data.name, '提前填写')
  assert.equal(page.data.loaded, true)
  const returning = page.back()
  finishList(listing)
  await returning
  const opening = page.open(data({ id: item.id }))
  const back = page.back()
  finishDetail(item)
  finishList(listing)
  await Promise.all([opening, back])
  assert.equal(page.data.view, 'home')
  assert.equal(page.data.item, null)
})
