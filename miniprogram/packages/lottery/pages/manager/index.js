const {isPointsShortfall,showPointsSupport}=require('../../../../utils/points-support')
const { confirmTheme, previewThemes } = require('../../../../utils/screen-theme')
const { call, peek, requestId, networkFailure } = require('../../../../utils/v2')
const titles = { home: '现场抽奖助手', create: '创建抽奖活动', manage: '抽奖管理',
  people: '人员名单', screen: '大屏展示', records: '中奖记录', settings: '设置' }
const labels = { setup: '待抽奖', ready: '待抽奖', drawing: '抽奖中', completed: '已结束', closed: '已结束' }
const rosterPlaceholder = '每行一人姓名，重名请备注，例如：\n张晓\n李悦\n王晨\n张晓（行政部）'
const themes = [
  { id: 'galaxy', name: '星河抽奖', hint: '蓝色星轨与金色揭晓' },
  { id: 'purple', name: '紫幕幸运', hint: '紫色星幕与金色揭晓' }
]
const confirm = (title, content) => new Promise(resolve => wx.showModal({
  title, content, success: result => resolve(result.confirm), fail: () => resolve(false)
}))
const parsePeople = value => value.split(/\r?\n/).map(line => {
  const [name, ...note] = line.trim().split(/[｜|]/)
  return { name: name.trim(), note: note.join('｜').trim() }
}).filter(person => person.name)
const pageSize = 50
const isEnded = status => ['completed', 'closed'].includes(status)
const activityView = item => ({ ...item, state: labels[item.status], ended: isEnded(item.status),
  rate: item.peopleCount ? Math.round(item.drawn / item.peopleCount * 100) : 0 })
const importView = (source, preview) => ({
  source, ...preview, names: preview.people.map(person => person.name).join('、')
})
const editableAwards = awards => awards.map(award => ({ ...award, limit: String(award.limit) }))
const newAward = () => ({ id: requestId(), name: '', prize: '', limit: '1' })
function awardFields(awards) {
  if (!awards.length) throw new Error('请至少添加一个奖项')
  return awards.map(({ name, prize, limit }, index) => {
    if (!name.trim()) throw new Error('请填写第 ' + (index + 1) + ' 个奖项的名称')
    if (!Number.isSafeInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > 500) {
      throw new Error('第 ' + (index + 1) + ' 个奖项的名额须为 1–500 的整数')
    }
    return { name: name.trim(), prize: prize.trim(), limit: Number(limit) }
  })
}

Page({
  data: {
    titles, rosterPlaceholder, themes, view: 'home', loggedIn: false, loaded: false, error: '', busy: false, pointsNotice: null, listLoading: false, detailLoading: false, detailReady: false, visibleItems: [], item: null,
    homeTabs: [{ id: 'all', label: '全部' }, { id: 'active', label: '进行中' }, { id: 'ended', label: '已结束' }],
    homeFilter: 'all', filtersOpen: false, editor: null,
    name: '', peopleText: '', peopleCount: 0, rosterDraft: '', importOpen: false, imported: null, checkins: [], rounds: [], sources: ['仅已签到', '本轮全部人员'],
    projectIndex: 0, roundIndex: 0, scopeIndex: 0, preview: null, query: '', shownPeople: [], awards: [], records: [],
    recordAward: 0, recordOptions: ['全部奖项'], moreRows: false
  },
  onLoad(options) {
    this.alive = true
    this.listItems = []
    this.rowLimit = pageSize
    this.directLotteryId = typeof options?.lotteryId === 'string' ? options.lotteryId : null
    this.entry = options?.checkinId ? { id: options.checkinId, round: Number(options.round) } : null
  },
  onShow() {
    this.visible = true
    const session = getApp().globalData.sessionToken
    if (session !== this.session) {
      this.session = session
      this.pending = null
      this.listRead = this.detailRead = null
      this.listItems = []
      this.snapshot = null
      this.recentSnapshot = null
      this.targetId = null
      this.setData({ view: 'home', item: null, visibleItems: [], shownPeople: [], records: [],
        checkins: [], preview: null, imported: null, importOpen: false, editor: null, pointsNotice: null, name: '', peopleText: '', peopleCount: 0,
        awards: [], rosterDraft: '', query: '', error: '', busy: false, loaded: false, homeFilter: 'all',
        listLoading: false, detailLoading: false, detailReady: false, loggedIn: !!session })
    }
    if (session) this.refresh()
  },
  onHide() { this.visible = false; clearTimeout(this.timer) },
  onUnload() { this.onHide(); this.alive = false },
  onIdentityChanged() { if (this.visible && this.session !== getApp().globalData.sessionToken) this.onShow() },
  onPullDownRefresh() { this.refresh(true).finally(() => wx.stopPullDownRefresh()) },
  home() { if (!this.data.busy) wx.reLaunch({ url: '/pages/home/index' }) },
  login() { wx.navigateTo({ url: '/pages/login/index' }) },
  closePointsPrompt() { this.setData({ pointsNotice: null }) },
  async run(task) {
    if (this.data.busy || !this.session) return
    const session = this.session
    clearTimeout(this.timer)
    this.detailRead = null
    this.setData({ busy: true, error: '' })
    try { await task() } catch (error) {
      if (this.alive && this.session === session) {
        if (isPointsShortfall(error)) showPointsSupport(this)
        else this.setData({ error: error.message })
      }
    } finally {
      if (this.alive && this.session === session) {
        this.setData({ busy: false })
        this.schedule()
      }
    }
  },
  refresh(force = false) {
    if (!this.session || this.data.busy) return Promise.resolve()
    if (this.data.view === 'home' && this.directLotteryId) return this.openActivity(this.directLotteryId)
    if (['home', 'create'].includes(this.data.view)) return this.loadList(force)
    return this.loadDetail(force)
  },
  applyListing(listing) {
    this.listItems = listing.items.map(activityView)
    this.setData({ loaded: true, price: listing.price, balance: listing.balance,
      visibleItems: this.visibleActivities(this.data.homeFilter) })
  },
  async loadList(force) {
    if (this.listRead) return
    const ticket = this.listRead = {}
    if (!this.data.loaded && !force) {
      const cached = peek?.('lottery.list')
      if (cached) this.applyListing(cached.value)
    }
    if (!this.data.loaded) this.setData({ listLoading: true })
    const current = () => this.alive && this.listRead === ticket && this.session === getApp().globalData.sessionToken
    try {
      const listing = await call('lottery.list')
      if (current()) this.applyListing(listing)
    } catch (error) {
      if (current() && ['home', 'create'].includes(this.data.view)) this.setData({ error: error.message })
    } finally {
      if (current()) {
        this.listRead = null
        if (this.data.listLoading) this.setData({ listLoading: false })
      }
    }
  },
  visibleActivities(filter) {
    const items = this.listItems.filter(item => filter === 'all' || item.ended === (filter === 'ended'))
    if (this.entry) items.sort((first, second) => Number(second.source?.checkinId === this.entry.id) -
      Number(first.source?.checkinId === this.entry.id))
    return items
  },
  filterHome(filter) { this.setData({ homeFilter: filter, visibleItems: this.visibleActivities(filter) }) },
  changeHomeFilter(event) { this.filterHome(event.currentTarget.dataset.filter) },
  async loadDetail(force = false) {
    const id = this.targetId
    if (!id || this.detailRead || this.data.busy) return
    const ticket = this.detailRead = {}
    const session = this.session
    const revision = !force && this.snapshot?.id === id ? this.snapshot.revision : undefined
    if (!this.data.detailReady && !this.data.detailLoading) this.setData({ detailLoading: true, error: '' })
    const current = () => this.alive && this.detailRead === ticket && this.targetId === id &&
      this.session === session && session === getApp().globalData.sessionToken
    try {
      const update = await call('lottery.get', { lotteryId: id, ...(revision === undefined ? {} : { ifRevision: revision }) })
      if (current() && (!this.snapshot || update.revision >= this.snapshot.revision)) {
        if (update.unchanged) {
          const patch = {}
          if (Array.isArray(update.themes)) {
            const themes = previewThemes(update.themes, getApp().globalData.baseUrl)
            if (JSON.stringify(themes) !== JSON.stringify(this.data.themes)) patch.themes = themes
          }
          if (update.screenBalance !== this.data.screenBalance) patch.screenBalance = update.screenBalance
          if (Object.keys(patch).length) this.setData(patch)
        } else this.applyItem(update)
      }
    } catch (error) {
      if (current()) {
        if (error.code === 'LOTTERY_NOT_FOUND') {
          this.snapshot = this.recentSnapshot = null
          this.listItems = this.listItems.filter(item => item.id !== id)
          this.show('manage', { item: null, detailReady: false, visibleItems: this.visibleActivities(this.data.homeFilter) })
        }
        this.setData({ error: error.message })
      }
    } finally {
      if (current()) {
        this.detailRead = null
        if (this.data.detailLoading) this.setData({ detailLoading: false })
        this.schedule()
      }
    }
  },
  schedule() {
    clearTimeout(this.timer)
    if (!this.visible || !this.targetId || this.data.busy || !this.data.detailReady || this.data.item?.ended ||
      !['manage', 'people', 'records', 'settings'].includes(this.data.view)) return
    this.timer = setTimeout(() => this.loadDetail(), 4000)
  },
  show(view, extra = {}) {
    this.rowLimit = pageSize
    this.setData({ view, error: '', pointsNotice: null, editor: null, importOpen: false, rosterDraft: '', query: '', filtersOpen: false, recordAward: 0,
      ...this.viewData(view, this.snapshot), ...extra })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    this.schedule()
  },
  back() {
    if (this.data.busy) return
    const { view, editor, importOpen } = this.data
    if (importOpen) return this.closeImport()
    if (editor) return this.closeEditor()
    if (view === 'home' || (this.directLotteryId && view === 'manage')) return wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/home/index' }) })
    if (!['manage', 'create'].includes(view)) {
      this.show('manage')
      return
    }
    this.detailRead = null
    this.targetId = null
    this.snapshot = null
    this.show('home', { item: null, detailReady: false, detailLoading: false, visibleItems: this.visibleActivities(this.data.homeFilter) })
    return this.loadList()
  },
  startCreate() {
    if (this.data.busy) return
    if (!this.session) return this.login()
    this.setData({ name: '', peopleText: '', peopleCount: 0, preview: null, imported: null, checkins: [], awards: [newAward()] })
    this.show('create')
    if (!this.data.loaded) this.loadList()
    if (this.entry) return this.openImport()
  },
  openImport() {
    return this.run(async () => {
      this.setData({ importOpen: true, preview: null })
      const { items } = await call('lottery.checkins')
      const preferred = this.data.view === 'create'
        ? this.data.imported?.source ?? (this.entry && { checkinId: this.entry.id, round: this.entry.round })
        : this.data.item?.source
      const projectIndex = Math.max(0, items.findIndex(item => item.id === preferred?.checkinId))
      const rounds = items[projectIndex]?.rounds ?? []
      const selectedRound = rounds.findIndex(round => round.number === preferred?.round)
      this.setData({ checkins: items, projectIndex, rounds,
        roundIndex: selectedRound < 0 ? Math.max(0, rounds.length - 1) : selectedRound,
        scopeIndex: preferred?.scope === 'all' ? 1 : 0 })
      await this.loadPreview()
    })
  },
  closeImport() { if (!this.data.busy) this.setData({ importOpen: false, preview: null, error: '' }) },
  confirmImport() {
    const { busy, preview, view, item } = this.data
    if (busy || !preview) return
    if (view === 'create') {
      this.setData({ imported: preview, importOpen: false, preview: null, error: '' })
      return
    }
    return this.run(async () => {
      try {
        await this.change('people.import', { source: preview.source, previewHash: preview.previewHash })
      } catch (error) {
        if (error.code === 'LOTTERY_IMPORT_CHANGED') await this.loadPreview()
        throw error
      }
      const added = this.data.item.peopleCount - item.peopleCount
      this.setData({ importOpen: false, preview: null })
      wx.showToast({ title: added ? '已导入 ' + added + ' 人' : '已关联签到名单', icon: 'none' })
    })
  },
  clearImport() { if (!this.data.busy) this.setData({ imported: null, error: '' }) },
  changeProject(event) {
    const projectIndex = Number(event.detail.value)
    const rounds = this.data.checkins[projectIndex]?.rounds ?? []
    this.setData({ projectIndex, rounds, roundIndex: rounds.length - 1 })
    this.run(() => this.loadPreview())
  },
  changeSource(event) {
    this.setData({ [event.currentTarget.dataset.field]: Number(event.detail.value) })
    this.run(() => this.loadPreview())
  },
  source() {
    const { checkins, projectIndex, rounds, roundIndex, scopeIndex } = this.data
    return { checkinId: checkins[projectIndex]?.id, round: rounds[roundIndex]?.number, scope: scopeIndex ? 'all' : 'signed' }
  },
  async loadPreview() {
    this.setData({ preview: null })
    const source = this.source()
    if (source.checkinId && source.round) this.setData({ preview: importView(source, await call('lottery.import.preview', source)) })
  },
  field(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }) },
  peopleInput(event) { this.setData({ peopleText: event.detail.value, peopleCount: parsePeople(event.detail.value).length }) },
  async mutate(command, body) {
    const key = JSON.stringify([command, body])
    if (this.pending?.key !== key) this.pending = { key, id: requestId() }
    try {
      const result = await call(command, body, this.pending.id)
      this.pending = null
      return result
    } catch (error) {
      if (error.status && error.status < 500) this.pending = null
      throw error
    }
  },
  create() {
    if (!this.data.loaded) return
    return this.run(async () => {
      const { name, peopleText, imported, price, balance, awards } = this.data
      if (!name.trim()) throw new Error('请填写活动名称')
      const people = parsePeople(peopleText)
      const body = { name: name.trim(), awards: awardFields(awards), confirmPrice: price,
        ...(imported ? { source: imported.source, previewHash: imported.previewHash } : { people }) }
      const sameRequest = this.pending?.key === JSON.stringify(['lottery.create', body])
      if (!sameRequest && balance < price) return showPointsSupport(this, {price,balance})
      if (!sameRequest && price > 0 && !await confirm('确认创建抽奖活动', '当前余额 ' + balance + ' 点，本次扣除 ' + price + ' 点。')) return
      try {
        const item = await this.mutate('lottery.create', body)
        this.listRead = null
        this.applyItem(item)
      } catch (error) {
        if (error.code === 'LOTTERY_IMPORT_CHANGED' && imported) {
          const preview = await call('lottery.import.preview', imported.source)
          this.setData({ imported: null, importOpen: true, preview: importView(imported.source, preview) })
        }
        if (['LOTTERY_PRICE', 'LOTTERY_BALANCE'].includes(error.code)) {
          const listing = await call('lottery.list').catch(() => null)
          if (listing) this.setData({ price: listing.price, balance: listing.balance })
        }
        throw error
      }
      this.show('manage')
    })
  },
  open(event) { return this.openActivity(event.currentTarget.dataset.id) },
  openActivity(id) {
    if (!id || this.data.busy) return Promise.resolve()
    const summary = this.listItems.find(item => item.id === id)
    const recent = this.recentSnapshot
    const detail = recent?.item.id === id && Date.now() - recent.at < 30000
      ? recent.item : peek?.('lottery.get', { lotteryId: id })?.value
    const cached = detail && (!summary || detail.revision >= summary.revision) ? detail : null
    this.targetId = id
    this.snapshot = cached
    this.detailRead = null
    const initial = cached || summary
    this.show('manage', { item: initial ? this.itemView(initial) : null, detailReady: !!cached, detailLoading: !cached,
      ...(cached ? { themes: previewThemes(cached.themes ?? themes, getApp().globalData.baseUrl), screenBalance: cached.screenBalance } : {}) })
    return this.loadDetail()
  },
  itemView(item) {
    const { people, batches, ...summary } = item
    return { ...activityView(summary), theme: summary.theme ?? 'galaxy', available: isEnded(summary.status) ? 0 : summary.peopleCount - summary.drawn }
  },
  settingsFields(item) {
    const awards = editableAwards(item.awards)
    this.settingsRevision = item.revision
    return { name: item.name, awards: awards.length || item.locked ? awards : [newAward()] }
  },
  applyItem(item) {
    if (!this.alive) return
    this.setData({ themes: previewThemes(item.themes ?? themes, getApp().globalData.baseUrl), screenBalance: item.screenBalance })
    const previous = this.snapshot
    const { view, query, recordAward } = this.data
    const summary = this.itemView(item)
    this.snapshot = item
    this.recentSnapshot = { item, at: Date.now() }
    this.targetId = item.id
    if (this.data.loaded) {
      const index = this.listItems.findIndex(activity => activity.id === item.id)
      if (index < 0) this.listItems.unshift(summary)
      else this.listItems[index] = summary
    }
    let settings = {}
    if (view === 'settings') {
      if (item.locked || previous?.id !== item.id) settings = this.settingsFields(item)
      else if (this.settingsRevision === previous.revision && item.name === previous.name &&
        JSON.stringify(item.awards) === JSON.stringify(previous.awards)) this.settingsRevision = item.revision
    }
    this.setData({ item: summary, detailLoading: false, detailReady: true, ...settings,
      ...this.viewData(view, item, query, recordAward) })
  },
  goto(event) {
    if (this.data.busy || !this.targetId) return
    const view = event.currentTarget.dataset.view
    this.show(view, view === 'settings' && this.snapshot ? this.settingsFields(this.snapshot) : {})
    if (!this.data.detailReady || view === 'screen') this.loadDetail()
  },
  viewData(view, item, query = '', recordAward = 0) {
    const search = query.trim().toLowerCase()
    if (view === 'people') {
      const matches = (item?.people || []).filter(person => !search || (person.name + ' ' + person.note).toLowerCase().includes(search))
      return { shownPeople: matches.slice(0, this.rowLimit), moreRows: matches.length > this.rowLimit }
    }
    if (view !== 'records' || !item) return {}
    const selected = item.awards[recordAward - 1]?.id
    const awards = new Map(item.awards.map(award => [award.id, award.name]))
    const records = []
    for (let index = item.batches.length - 1; index >= 0 && records.length <= this.rowLimit; index--) {
      const batch = item.batches[index]
      if (selected && batch.awardId !== selected) continue
      const names = batch.winners.filter(winner => !search || winner.name.toLowerCase().includes(search)).map(winner => winner.name)
      if (names.length) records.push({ id: batch.id, award: awards.get(batch.awardId),
        time: new Date(batch.drawnAt).toLocaleString(), names: names.join('、') })
    }
    return { records: records.slice(0, this.rowLimit), moreRows: records.length > this.rowLimit,
      recordOptions: ['全部奖项', ...item.awards.map(award => award.name)] }
  },
  showMoreRows() {
    this.rowLimit += pageSize
    this.setData(this.viewData(this.data.view, this.snapshot, this.data.query, this.data.recordAward))
  },
  search(event) {
    const query = event.detail.value
    this.rowLimit = pageSize
    this.setData({ query, ...this.viewData(this.data.view, this.snapshot, query, this.data.recordAward) })
  },
  clearSearch() { this.search({ detail: { value: '' } }) },
  toggleFilters() { this.setData({ filtersOpen: !this.data.filtersOpen }) },
  changeRecordAward(event) {
    const recordAward = Number(event.detail.value)
    this.rowLimit = pageSize
    this.setData({ recordAward, ...this.viewData('records', this.snapshot, this.data.query, recordAward) })
  },
  async change(action, fields = {}) {
    const { id, revision } = this.data.item
    const result = await this.mutate('lottery.' + action, { lotteryId: id, revision, ...fields })
    if (result.deleted) {
      this.directLotteryId = null
      this.targetId = null
      this.snapshot = null
      this.recentSnapshot = null
      this.listRead = null
      this.listItems = this.listItems.filter(item => item.id !== id)
      this.show('home', { item: null, listLoading: false, detailReady: false, visibleItems: this.visibleActivities(this.data.homeFilter) })
    } else this.applyItem(result)
  },
  addPerson() {
    if (!this.data.busy && !this.data.item.ended) this.setData({ editor: { type: 'add', title: '添加人员', name: '', note: '' }, error: '' })
  },
  edit(event) {
    if (this.data.busy || this.data.item.locked) return
    const person = this.snapshot?.people.find(person => person.id === event.currentTarget.dataset.id)
    if (person) this.setData({ editor: { ...person, type: 'edit', title: '编辑人员' }, error: '' })
  },
  closeEditor() { if (!this.data.busy) this.setData({ editor: null, error: '' }) },
  batchEditor() { this.setData({ editor: { type: 'batch', title: '批量添加人员', roster: '' }, error: '' }) },
  supplementRoster() {
    if (this.data.busy || this.data.item.ended) return
    this.show('people')
    if (this.data.detailReady && this.data.item.peopleCount) this.addPerson()
  },
  saveRoster() {
    return this.run(async () => {
      await this.change('people.add', { people: parsePeople(this.data.rosterDraft) })
      this.setData({ rosterDraft: '' })
    })
  },
  savePerson() {
    return this.run(async () => {
      const { id, name, note, type, roster } = this.data.editor
      if (type === 'edit') await this.change('people.edit', { personId: id, name, note })
      else await this.change('people.add', { people: type === 'batch' ? parsePeople(roster) : [{ name, note }] })
      this.setData({ editor: null })
    })
  },
  removePerson() {
    return this.run(async () => {
      const { id, name } = this.data.editor
      if (!await confirm('移除参与人员？', '将「' + name + '」从本场候选名单移除。')) return
      await this.change('people.remove', { personId: id })
      this.setData({ editor: null })
    })
  },
  addAward() {
    const awards = this.data.awards
    if (awards.length < 20) this.setData({ awards: [...awards, newAward()] })
  },
  awardField(event) {
    const { index, field } = event.currentTarget.dataset
    this.setData({ ['awards[' + index + '].' + field]: event.detail.value })
  },
  moveAward(event) {
    const { index, direction } = event.currentTarget.dataset
    const awards = this.data.awards.slice(), target = Number(index) + Number(direction)
    if (direction === 'remove') awards.splice(Number(index), 1)
    else if (target >= 0 && target < awards.length) [awards[index], awards[target]] = [awards[target], awards[index]]
    this.setData({ awards })
  },
  awardMenu(event) {
    if (this.data.busy || (this.data.view === 'settings' && this.data.item.locked)) return
    const index = Number(event.currentTarget.dataset.index)
    const options = [...(index > 0 ? [{ label: '上移', direction: -1 }] : []),
      ...(index < this.data.awards.length - 1 ? [{ label: '下移', direction: 1 }] : []), { label: '删除', direction: 'remove' }]
    wx.showActionSheet({ itemList: options.map(option => option.label), success: ({ tapIndex }) => {
      const chosen = options[tapIndex]
      if (chosen) this.moveAward({ currentTarget: { dataset: { index, direction: chosen.direction } } })
    } })
  },
  saveSettings() {
    return this.run(async () => {
      const name = this.data.name.trim()
      if (!name) throw new Error('请填写活动名称')
      if (this.settingsRevision !== this.data.item.revision) throw new Error('设置已更新，请返回后重新打开设置')
      await this.change('settings.save', { name, awards: awardFields(this.data.awards), revision: this.settingsRevision })
      this.show('manage')
      wx.showToast({ title: '设置已保存', icon: 'none' })
    })
  },
  copyScreen() {
    return this.run(async () => {
      const result = await call('lottery.screen.link', { lotteryId: this.data.item.id })
      wx.setClipboardData({ data: getApp().globalData.baseUrl + result.url })
    })
  },
  rotate() { return this.run(async () => { if (await confirm('更换大屏链接？', '旧链接将立即失效。')) await this.change('screen.rotate', { confirm: true }) }) },
  selectTheme(event) {
    return this.run(async () => {
      const theme = event.detail?.theme ?? event.currentTarget.dataset.theme
      const id = this.data.item.id, session = this.session
      if (theme === this.data.item.theme) return
      const choice = this.data.themes.find(option => option.id === theme)
      if (!await confirmTheme(choice, this.data.screenBalance, details => showPointsSupport(this, details)) || !this.alive || this.session !== session || this.data.item?.id !== id) return
      await this.change('screen.theme', { theme, confirmPrice: choice.points || 0 })
      wx.showToast({ title: '大屏场景已更新', icon: 'none' })
    })
  },
  remove() {
    return this.run(async () => {
      if (!await confirm('删除未开奖活动？', '活动及名单将永久移除，已扣点数不返还。')) return
      if (await confirm('确认永久删除？', this.data.item.name)) await this.change('delete', { confirm: true })
    })
  },
  exportExcel() {
    return this.run(async () => {
      const { baseUrl, sessionToken } = getApp().globalData
      const data = await new Promise((resolve, reject) => wx.request({
        url: baseUrl + '/api/v2/lottery/export', method: 'POST', data: { lotteryId: this.data.item.id },
        header: { Authorization: 'Bearer ' + sessionToken, 'Content-Type': 'application/json' },
        responseType: 'arraybuffer', success: response => response.statusCode === 200 ? resolve(response.data) : reject(new Error('导出失败，请刷新后重试')),
        fail: error => reject(networkFailure(error))
      }))
      if (!this.alive || getApp().globalData.sessionToken !== sessionToken) return
      const filePath = wx.env.USER_DATA_PATH + '/lottery-report.xlsx'
      await new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({ filePath, data, success: resolve, fail: reject }))
      if (!this.alive || getApp().globalData.sessionToken !== sessionToken) return
      await new Promise((resolve, reject) => wx.openDocument({ filePath, fileType: 'xlsx', showMenu: true, success: resolve, fail: reject }))
    })
  }
})
