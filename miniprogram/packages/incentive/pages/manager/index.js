const {isPointsShortfall,showPointsSupport}=require('../../../../utils/points-support')
const { confirmTheme } = require('../../../../utils/screen-theme')
const { call, peek, requestId, networkFailure } = require('../../../../utils/v2')
const titles = { home: '积分激励小管家', create: '创建积分活动', created: '创建成功', join: '凭密码进入', score: '积分管理',
  people: '成员管理', records: '积分统计与记录', settings: '更多设置', managers: '协同管理', growth: '成长规则', screen: '大屏展示' }
const sources = ['全部来源', '手动增加', '手动扣减', '签到积分', '撤销处理']
const rosterPlaceholder = '每行一人姓名，重名请备注，例如：\n张晓\n李悦\n王晨\n张晓（行政部）'
const homeTabs = [{ id: 'all', label: '全部' }, { id: 'created', label: '由我创建' }, { id: 'managed', label: '协同管理' }]
const homeEmpty = { all: '还没有任何积分活动', created: '还没有创建的积分活动', managed: '还没有协同管理的积分活动' }
const sourceKeys = ['', 'add', 'deduct', 'checkin', 'reversal']
const modal = options => new Promise(resolve => wx.showModal({ ...options, success: resolve, fail: () => resolve({ confirm: false }) }))
const confirm = async (title, content) => (await modal({ title, content })).confirm
const initial = () => ({ screen: 'home', item: null, detailReady: false, detailLoading: false, pointsNotice: null, createdId: '', items: [], visibleItems: [], filter: 'all', loggedIn: false, busy: false, loading: false, error: '',
  checkins: [], checkinIndex: 0, name: '', roster: '', selectedCheckin: null, importOpen: false, importLoading: false, importIndex: 0, code: '', query: '', people: [], picked: {}, pickedCount: 0,
  batch: false, retry: false, editor: null, records: [], more: false, stats: false, filtersOpen: false,
  recordNames: ['全部成员'], recordPerson: 0, recordSource: 0, from: '', to: '', growth: [] })
const filterProjects = (items, filter) => filter === 'all' ? items : items.filter(item => item.owner === (filter === 'created'))
const formatTime = at => new Date(at + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
const pausesPolling = screen => ['create', 'created', 'join', 'growth'].includes(screen)
const rosterPageSize = 60

Page({
  data: { ...initial(), titles, sources, homeTabs, homeEmpty, rosterPlaceholder },
  onLoad() { this.alive = true; this.epoch = 0 },
  onShow() {
    this.visible = true
    const session = getApp().globalData.sessionToken || ''
    if (session !== this.session) return this.onIdentityChanged()
    this.refresh()
  },
  onHide() { this.visible = false; clearTimeout(this.poll) },
  onUnload() { this.onHide(); this.alive = false; this.epoch++ },
  onIdentityChanged() {
    this.session = getApp().globalData.sessionToken || ''
    this.epoch++
    this.pending = null
    this.loadedHome = false
    this.refreshing = null
    this.importRequest = null
    this.setData({ ...initial(), loggedIn: !!this.session })
    if (this.visible) this.refresh()
  },
  schedule() {
    clearTimeout(this.poll)
    if (this.visible && this.session && !this.data.busy && !pausesPolling(this.data.screen)) {
      const interval = this.data.screen === 'score' ? 3500 : 10000
      this.poll = setTimeout(() => this.refresh(), interval)
    }
  },
  async onPullDownRefresh() {
    try { await this.refresh(true) } finally { wx.stopPullDownRefresh() }
  },
  async refresh(force = false) {
    if (!this.session || this.refreshing || this.data.busy) return this.schedule()
    const { screen, item, detailReady } = this.data
    if (pausesPolling(screen)) return
    clearTimeout(this.poll)
    const ticket = { epoch: this.epoch, screen, id: item?.id }
    this.refreshing = ticket
    const current = () => this.alive && this.epoch === ticket.epoch && this.data.screen === screen &&
      this.data.item?.id === ticket.id && !this.data.busy && this.refreshing === ticket
    if (!item && !this.loadedHome && !force) {
      const cached = peek?.('incentive.list')
      if (cached) { this.loadedHome = true; this.setItems(cached.value.items) }
    }
    const showLoading = !item && !this.loadedHome
    if (showLoading) this.setData({ loading: true })
    if (item && !detailReady && !this.data.detailLoading) this.setData({ detailLoading: true, error: '' })
    try {
      if (!item) {
        const result = await call('incentive.list')
        if (current()) { this.loadedHome = true; this.setItems(result.items, this.pending ? {} : { error: '' }) }
      } else {
        const latest = await call('incentive.get', { projectId: item.id, ...(screen === 'screen' ? { includeScreenThemes: true } : {}),
          ...(force || !detailReady ? {} : { ifRevision: item.revision }) })
        if (!current()) return
        if (latest.unchanged && this.data.screen === 'screen' && Array.isArray(latest.screenThemes)) this.setData({ 'item.screenThemes': this.previewThemes(latest.screenThemes), 'item.screenBalance': latest.screenBalance })
        if (!latest.unchanged && (!detailReady || latest.revision !== item.revision || force)) {
          this.setItem(latest)
          if (screen === 'records') await this.fetchRecords(false, current)
        }
        if (current() && !this.pending && this.data.error && (!detailReady || force || latest.revision !== item.revision)) this.setData({ error: '' })
      }
    } catch (error) {
      if (current()) this.handleError(error, true)
    } finally {
      if (this.refreshing === ticket) {
        this.refreshing = null
        if (showLoading && this.alive) this.setData({ loading: false })
        if (this.data.detailLoading && this.alive) this.setData({ detailLoading: false })
        this.schedule()
      }
    }
  },
  setItems(items, extra = {}) {
    const previous = this.data.items
    if (previous.length === items.length && items.every((item, index) => {
      const prior = previous[index]
      return prior.id === item.id && prior.revision === item.revision && prior.name === item.name &&
        prior.count === item.count && prior.owner === item.owner && prior.lastRecordAt === item.lastRecordAt
    })) {
      if (extra.error !== undefined && extra.error !== this.data.error) this.setData(extra)
      return
    }
    const projects = items.map(item => ({
      ...item,
      recent: item.lastRecordAt === null ? '暂无记录'
        : Number.isFinite(item.lastRecordAt) ? '最近记录：' + formatTime(item.lastRecordAt).replace(/-/g, '/') : ''
    }))
    this.setData({ ...extra, items: projects, visibleItems: filterProjects(projects, this.data.filter) })
  },
  filterItems(e) {
    const filter = e.currentTarget.dataset.filter
    if (filter !== this.data.filter) this.setData({ filter, visibleItems: filterProjects(this.data.items, filter) })
  },
  closePointsPrompt() { this.setData({ pointsNotice: null }) },
  handleError(error, quiet = false) {
    if (isPointsShortfall(error)) return showPointsSupport(this)
    if (['INCENTIVE_NOT_FOUND', 'INCENTIVE_FORBIDDEN'].includes(error.code) && this.data.item) {
      this.pending = null
      this.setItems(this.data.items.filter(item => item.id !== this.data.item.id))
      this.setData({ item: null, detailReady: false, people: [], screen: 'home', editor: null, records: [], retry: false })
    }
    if (!quiet || !this.pending) this.setData({ error: error.message || '操作未完成，请重试' })
  },
  async run(fn) {
    if (this.data.busy || !this.session) return
    const epoch = this.epoch
    clearTimeout(this.poll)
    this.refreshing = null
    this.setData({ busy: true, loading: false, error: '' })
    try { await fn() } catch (error) {
      if (this.alive && epoch === this.epoch) this.handleError(error)
    } finally {
      if (this.alive && epoch === this.epoch) { this.setData({ busy: false }); this.schedule() }
    }
  },
  login() { wx.navigateTo({ url: '/pages/login/index' }) },
  home() { if (this.pending || this.data.busy) return; wx.reLaunch({ url: '/pages/home/index' }) },
  transition(screen, extra = {}) {
    this.refreshing = null
    this.importRequest = null
    const item = extra.item || this.data.item
    this.rosterLimit = rosterPageSize
    const roster = screen === 'people' || screen === 'score'
      ? this.peopleFields(item, screen, extra.query ?? this.data.query) : { people: [], morePeople: false }
    this.setData({ detailLoading: false, ...extra, screen, error: '', pointsNotice: null, editor: null, loading: false, importLoading: false, ...roster })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    this.schedule()
  },
  back() {
    if (this.data.busy) return
    if (this.data.importOpen) return this.closeCheckinImport()
    if (this.data.editor) return this.closeEditor()
    if (this.pending) { this.setData({ error: '请先重试并确认上次操作结果' }); return }
    const { screen } = this.data
    if (screen === 'home') { wx.navigateBack({ fail: () => this.home() }); return }
    if (['create', 'created', 'join', 'score'].includes(screen)) {
      this.transition('home', { item: null, detailReady: false, createdId: '' }); return this.refresh()
    }
    if (screen === 'growth') this.transition('settings')
    else if (screen === 'managers') this.transition('settings')
    else this.transition('score')
  },
  go(e) {
    const { screen } = e.currentTarget.dataset
    if (this.data.busy || this.pending) return
    if (this.data.screen === 'score' && !this.data.detailReady) return
    if (!this.session) return this.login()
    if (this.data.screen === 'created' && screen === 'score') {
      if (this.data.item) this.transition('score', { createdId: '' })
      return
    }
    if (screen === 'create') {
      return this.transition('create', { name: '', roster: '', selectedCheckin: null, importOpen: false, importIndex: 0, checkins: [] })
    }
    if (screen === 'growth') this.setData({ growth: this.data.item.thresholds.map(String) })
    if (screen === 'records') {
      this.setData({ records: [], more: false, stats: false, filtersOpen: false, recordPerson: 0, recordSource: 0, from: '', to: '' })
      this.transition(screen)
      return this.run(() => this.fetchRecords())
    }
    this.transition(screen)
    if (screen === 'screen') return this.refresh()
  },
  requireName(info) {
    if (info.name) return true
    wx.navigateTo({ url: '/pages/login/index?profile=1' })
    return false
  },
  field(e) { this.setData({ [e.currentTarget.dataset.key]: e.detail.value }) },
  picker(e) { this.setData({ [e.currentTarget.dataset.key]: Number(e.detail.value) }) },
  async apply(command, body, after) {
    if (this.pending) throw new Error('请先重试并确认上次操作结果')
    this.pending = { command, body, after, id: requestId() }
    return this.send()
  },
  async send() {
    const op = this.pending, epoch = this.epoch
    if (!op) return
    let result
    try {
      result = await call(op.command, op.body, op.id)
    } catch (error) {
      if (!this.alive || epoch !== this.epoch) return
      const retry = !!(error.uncertain || error.status >= 500 || error.code === 'CONFLICT')
      if (!retry) this.pending = null
      this.setData({ retry })
      if (retry) throw new Error('暂时无法确认操作结果，请重试本次操作')
      if (error.code === 'INCENTIVE_CONFLICT' && this.data.item) await this.loadItem(this.data.item.id)
      throw error
    }
    if (!this.alive || epoch !== this.epoch) return
    this.pending = null
    this.setData({ retry: false })
    await op.after(result)
  },
  retry() { return this.run(() => this.send()) },
  async openCheckinImport() {
    if (this.data.busy || this.pending || this.importRequest || this.data.screen !== 'create') return
    const ticket = this.importRequest = {}
    const current = () => this.alive && this.importRequest === ticket && this.data.screen === 'create'
    this.setData({ importLoading: true, error: '' })
    try {
      const checkins = (await call('incentive.checkins')).filter(item => item.count > 0)
      if (!current() || this.data.busy) return
      if (!checkins.length) return wx.showToast({ title: '还没有可导入的签到项', icon: 'none' })
      if (wx.hideKeyboard) wx.hideKeyboard()
      const importIndex = Math.max(0, checkins.findIndex(item => item.id === this.data.selectedCheckin?.id))
      this.setData({ checkins, importOpen: true, importIndex })
    } catch (error) {
      if (current() && !this.data.busy) this.handleError(error)
    } finally {
      if (current()) {
        this.importRequest = null
        this.setData({ importLoading: false })
      }
    }
  },
  selectCheckinImport(e) {
    if (!this.data.busy) this.setData({ importIndex: e.detail.value[0], error: '' })
  },
  closeCheckinImport() { this.setData({ importOpen: false, error: '' }) },
  confirmCheckinImport() {
    const selected = this.data.checkins[this.data.importIndex]
    if (!selected) return
    return this.run(async () => {
      const epoch = this.epoch
      const detail = await call('checkin.get', { checkinId: selected.id, rosterOnly: true })
      if (!this.alive || epoch !== this.epoch) return
      if (!detail.owner) throw new Error('请选择本人创建的签到项')
      const names = detail.names ?? detail.people.map(person => person.name)
      if (!names.length) throw new Error('该签到项暂无成员')
      const selectedCheckin = { ...selected, name: detail.name, count: names.length, roster: names.join('\n') }
      this.setData({ selectedCheckin, importOpen: false, error: '' })
    })
  },
  clearCheckinImport() { this.setData({ selectedCheckin: null }) },
  create() {
    return this.run(async () => {
      const name = this.data.name.trim()
      if (!name) throw new Error('请填写积分活动名称')
      const checkinId = this.data.selectedCheckin?.id
      const names = this.data.roster.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      if (!checkinId) {
        if (!names.length || names.length > 500) throw new Error('请填写 1 至 500 名成员，或导入签到成员')
        if (names.some(value => value.length > 40)) throw new Error('每位成员的姓名最多 40 字')
        if (new Set(names).size !== names.length) throw new Error('名单有重名，请用括号备注区分')
      }
      const info = await call('incentive.list', { metaOnly: true })
      if (!this.requireName(info)) return
      if (info.balance < info.price) return showPointsSupport(this, info)
      if (!await confirm('创建积分项？', '本次使用 ' + info.price + ' 点，当前余额 ' + info.balance + ' 点。')) return
      const members = checkinId ? { checkinId } : { names }
      await this.apply('incentive.create', { name, ...members, confirmPrice: info.price }, ({ id }) => {
        this.transition('created', { createdId: id, item: null, name })
        return this.open(id, 'created')
      })
    })
  },
  retryCreated() {
    if (this.data.screen === 'created' && this.data.createdId) {
      return this.run(() => this.open(this.data.createdId, 'created'))
    }
  },
  join() {
    return this.run(async () => {
      const code = this.data.code.trim()
      if (!/^\d{6}$/.test(code)) throw new Error('请输入 6 位管理密码')
      if (!this.requireName(await call('incentive.list', { metaOnly: true }))) return
      await this.apply('incentive.join', { code }, r => this.open(r.id, 'score'))
    })
  },
  openRow(e) {
    if (this.data.busy || !this.session || this.data.screen !== 'home') return
    const id = e.currentTarget.dataset.id, summary = this.data.items.find(item => item.id === id)
    if (!summary) return
    const cached = peek?.('incentive.get', { projectId: id })?.value
    const fields = cached && cached.revision >= summary.revision ? this.itemFields(cached, {})
      : { item: summary, detailReady: false, detailLoading: true, picked: {}, pickedCount: 0 }
    this.transition('score', { ...fields, query: '', batch: false, code: '' })
    return this.refresh()
  },
  async open(id, screen) {
    const epoch = this.epoch
    const item = await call('incentive.get', { projectId: id })
    if (!this.alive || epoch !== this.epoch) return
    this.transition(screen, { ...this.itemFields(item, {}), query: '', batch: false, code: '' })
  },
  async loadItem(id) { this.setItem(await call('incentive.get', { projectId: id })) },
  setItem(item) {
    const { screen, query, picked } = this.data
    const fields = this.itemFields(item, picked)
    if (screen === 'people' || screen === 'score') Object.assign(fields, this.peopleFields(item, screen, query))
    this.setData(fields)
  },
  previewThemes(themes) {
    if (!themes?.some(theme => theme.preview)) return themes
    const base = getApp().globalData.baseUrl.replace(/\/$/, '')
    return themes.map(theme => theme.preview ? { ...theme, preview: base + theme.preview } : theme)
  },
  itemFields(item, selection) {
    const active = new Set(item.people.map(p => p.id))
    const picked = Object.fromEntries(Object.keys(selection).filter(id => active.has(id)).map(id => [id, true]))
    const recordNames = ['全部成员', ...item.recordPeople.map(p => p.name + (p.removed ? '（已移除）' : ''))]
    return { item: { ...item, screenThemes: this.previewThemes(item.screenThemes) }, detailReady: true, picked, pickedCount: Object.keys(picked).length, recordNames }
  },
  search(e) { this.setQuery(e.detail.value) },
  clearSearch() { this.setQuery('') },
  setQuery(query) {
    this.rosterLimit = rosterPageSize
    this.setData({ query, ...this.peopleFields(this.data.item, this.data.screen, query) })
  },
  peopleFields(item, screen, query) {
    const matches = this.visiblePeople(item, screen, query)
    const limit = this.rosterLimit ?? rosterPageSize
    return { people: matches.slice(0, limit), morePeople: matches.length > limit }
  },
  showMorePeople() {
    this.rosterLimit = (this.rosterLimit ?? rosterPageSize) + rosterPageSize
    this.setData(this.peopleFields(this.data.item, this.data.screen, this.data.query))
  },
  visiblePeople(item, screen, query) {
    const term = query.trim()
    const people = (item?.people || []).filter(p => p.name.includes(term))
    if (screen !== 'people') return people
    people.sort((a, b) => b.score - a.score)
    if (item?.screenMode !== 'beast') return people
    return people.map(p => ({ ...p, beastName: item.beasts[p.beast], stageName: item.stages[p.stage] }))
  },
  toggleBatch() { this.setData({ batch: !this.data.batch, picked: {}, pickedCount: 0 }) },
  pickPerson(e) {
    const id = e.currentTarget.dataset.id, picked = { ...this.data.picked }
    if (picked[id]) delete picked[id]
    else picked[id] = true
    this.setData({ picked, pickedCount: Object.keys(picked).length })
  },
  change(command, fields = {}, after) {
    const { id, revision } = this.data.item
    return this.apply('incentive.' + command, { projectId: id, revision, ...fields }, async result => {
      if (after && ['score', 'delete'].includes(command)) await after(result)
      if (!result.deleted) await this.loadItem(id)
      if (after && !['score', 'delete'].includes(command)) await after(result)
    })
  },
  score(ids, delta, reason) {
    return this.change('score', { personIds: ids, delta, reason }, () => {
      this.setData({ editor: null, picked: {}, pickedCount: 0, batch: false })
      wx.showToast({ title: delta > 0 ? '已加分' : '已扣分', icon: 'success' })
    })
  },
  tapScore(e) {
    if (this.data.busy || this.pending) return
    if (this.data.batch) return this.pickPerson(e)
    return this.custom(e)
  },
  custom(e) {
    const id = e.currentTarget.dataset.id
    const ids = id ? [id] : Object.keys(this.data.picked)
    if (!ids.length) return
    const person = id && this.data.item.people.find(member => member.id === id)
    this.setData({ editor: { type: 'score', title: person ? person.name : '批量记分 · ' + ids.length + ' 人', ids, value: '', note: '', sign: 1 } })
  },
  editPerson(e) {
    const id = e.currentTarget.dataset.id, p = this.data.item.people.find(person => person.id === id)
    if (!p || this.data.item.checkinId && this.data.item.screenMode !== 'beast') return
    this.setData({ editor: { type: 'person', title: this.data.item.checkinId ? '选择灵兽' : '编辑成员', id, value: p.name, note: p.note, beast: p.beast } })
  },
  addPeople(e) {
    const type = e.currentTarget.dataset.type
    this.setData({ editor: { type, title: type === 'batch' ? '批量导入成员' : '添加成员', value: '', note: '' } })
  },
  switchToBatch() { this.setData({ 'editor.type': 'batch', 'editor.title': '批量添加成员' }) },
  editField(e) { this.setData({ ['editor.' + e.currentTarget.dataset.key]: e.detail.value }) },
  editBeast(e) { this.setData({ 'editor.beast': Number(e.detail.value) }) },
  editSign(e) { this.setData({ 'editor.sign': Number(e.currentTarget.dataset.sign) }) },
  closeEditor() { if (!this.data.busy && !this.pending) this.setData({ editor: null }) },
  saveEditor() {
    return this.run(async () => {
      const edit = this.data.editor
      const close = () => this.setData({ editor: null })
      if (edit.type === 'score') {
        if (!/^\d{1,6}$/.test(edit.value) || !Number(edit.value)) throw new Error('请输入 1–999999 的整数分值')
        return this.score(edit.ids, edit.sign * Number(edit.value), edit.note)
      }
      if (edit.type === 'person') {
        const fields = { personId: edit.id }
        if (this.data.item.screenMode === 'beast') fields.beast = edit.beast
        if (!this.data.item.checkinId) Object.assign(fields, { name: edit.value, note: edit.note })
        return this.change('people.edit', fields, close)
      }
      if (edit.type === 'rename') return this.change('rename', { name: edit.value }, close)
      const names = (edit.type === 'batch' ? edit.value.split(/\r?\n/) : [edit.value]).map(x => x.trim()).filter(Boolean)
      if (!names.length) throw new Error('请填写成员姓名')
      return this.change('people.add', { names, note: edit.note }, close)
    })
  },
  removePerson() {
    return this.run(async () => {
      const { id, value } = this.data.editor
      if (await confirm('移除成员？', '将移除 ' + value + '，历史积分记录会保留。')) await this.change('people.remove', { personId: id }, () => this.setData({ editor: null }))
    })
  },
  async fetchRecords(append = false, current = () => this.alive && this.data.screen === 'records') {
    const d = this.data, projectId = d.item.id
    if (d.from && d.to && d.from > d.to) throw new Error('结束日期不能早于起始日期')
    const from = d.from ? Date.parse(d.from + 'T00:00:00+08:00') : undefined
    const to = d.to ? Date.parse(d.to + 'T00:00:00+08:00') + 86400000 : undefined
    const result = await call('incentive.records', {
      projectId, offset: append ? d.records.length : 0, personId: d.item.recordPeople[d.recordPerson - 1]?.id,
      source: sourceKeys[d.recordSource], from, to
    })
    if (!current() || this.data.item?.id !== projectId) return
    const rows = result.items.map(x => ({ ...x, time: formatTime(x.at) }))
    this.setData({ records: append ? [...d.records, ...rows] : rows, more: result.more })
  },
  filterRecords(e) {
    this.picker(e)
    this.setData({ records: [], more: false })
    return this.run(() => this.fetchRecords())
  },
  dateRecords(e) {
    this.field(e)
    this.setData({ records: [], more: false })
    return this.run(() => this.fetchRecords())
  },
  clearDates() {
    this.setData({ from: '', to: '', records: [], more: false })
    return this.run(() => this.fetchRecords())
  },
  moreRecords() { return this.run(() => this.fetchRecords(true)) },
  changeRecordTab(e) { this.setData({ stats: e.currentTarget.dataset.stats }) },
  toggleFilters() { this.setData({ filtersOpen: !this.data.filtersOpen }) },
  rename() { this.setData({ editor: { type: 'rename', title: '修改积分项名称', value: this.data.item.name } }) },
  link() {
    return this.run(async () => {
      const items = await call('incentive.checkins')
      if (!items.length) throw new Error('请先创建一个签到项')
      this.setData({ checkinIndex: 0, checkins: items, editor: { type: 'link', title: '关联签到项' } })
    })
  },
  linkSelected() {
    return this.run(async () => {
      const selected = this.data.checkins[this.data.checkinIndex]
      if (!await confirm('关联 ' + selected.name + '？', '将导入该签到项的成员和已有签到积分。原积分记录仍可在历史明细中查看。')) return
      await this.change('link', { checkinId: selected.id }, () => this.setData({ editor: null }))
    })
  },
  unlink() {
    return this.run(async () => {
      if (await confirm('解除签到关联？', '保留当前成员和积分，停止同步签到。')) await this.change('unlink')
    })
  },
  removeProject() {
    return this.run(async () => {
      if (!await confirm('删除积分活动？', '成员、积分和大屏地址将一并清除。')) return
      if (!await confirm('确认永久删除？', '「' + this.data.item.name + '」删除后无法恢复。')) return
      await this.change('delete', { confirm: true }, async () => {
        this.setData({ item: null, people: [] }); this.transition('home')
        this.setItems((await call('incentive.list')).items)
      })
    })
  },
  copyCode() { wx.setClipboardData({ data: this.data.item.code }) },
  rotateCode() {
    return this.run(async () => {
      if (await confirm('重置管理密码？', '旧密码与现有协同管理权限将失效。')) await this.change('code.rotate')
    })
  },
  removeManager(e) {
    const { id, name } = e.currentTarget.dataset
    return this.run(async () => {
      if (await confirm('移除协同管理者？', name + ' 将失去这个积分项的管理权限。')) await this.change('manager.remove', { userId: id })
    })
  },
  growthInput(e) { this.setData({ ['growth[' + e.currentTarget.dataset.index + ']']: e.detail.value }) },
  saveGrowth() {
    return this.run(async () => {
      if (this.data.growth.some(x => !/^\d+$/.test(x))) throw new Error('请填写整数阈值')
      await this.change('thresholds', { thresholds: this.data.growth.map(Number) }, () => this.transition('settings'))
    })
  },
  chooseScreenTheme(e) {
    const theme = e.detail?.theme ?? e.currentTarget.dataset.theme
    if (theme === this.data.item.screenTheme) return
    return this.run(async () => {
      const { id, screenThemes, screenBalance } = this.data.item
      const epoch = this.epoch, choice = screenThemes.find(option => option.id === theme)
      if (await confirmTheme(choice, screenBalance, details => showPointsSupport(this, details)) && this.alive && this.epoch === epoch && this.data.item?.id === id) {
        await this.change('screen.theme', { theme, confirmPrice: choice.points || 0 })
      }
    })
  },
  copyScreen() {
    return this.run(async () => {
      const epoch = this.epoch
      const projectId = this.data.item.id
      if (!this.data.item.screenEnabled) {
        await call('incentive.screen.enable', { projectId })
        if (!this.alive || epoch !== this.epoch || this.data.item?.id !== projectId) return
        await this.loadItem(projectId)
      }
      const { secret } = await call('incentive.screen.link', { projectId })
      if (!this.alive || epoch !== this.epoch) return
      const base = getApp().globalData.baseUrl.replace(/\/$/, '')
      wx.setClipboardData({ data: base + '/incentive-screen.html#' + secret })
    })
  },
  rotateScreen() {
    return this.run(async () => {
      if (await confirm('更换大屏地址？', '旧地址将立即失效。')) await this.change('screen.rotate')
    })
  },
  exportExcel() {
    return this.run(async () => {
      const { baseUrl, sessionToken } = getApp().globalData, { id, name } = this.data.item
      const data = await new Promise((resolve, reject) => wx.request({
        url: baseUrl + '/api/v2/incentive/export', method: 'POST', data: { projectId: id },
        header: { Authorization: 'Bearer ' + sessionToken, 'Content-Type': 'application/json' },
        responseType: 'arraybuffer', timeout: 60000,
        success: r => r.statusCode === 200 ? resolve(r.data) : reject(new Error('导出失败，请刷新后重试')),
        fail: e => reject(networkFailure(e))
      }))
      if (!this.alive || sessionToken !== getApp().globalData.sessionToken) return
      await new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
        filePath: wx.env.USER_DATA_PATH + '/incentive-report.xlsx', data, success: resolve,
        fail: () => reject(new Error('Excel 保存失败，请检查可用空间'))
      }))
      if (!this.alive || sessionToken !== getApp().globalData.sessionToken) return
      wx.openDocument({ filePath: wx.env.USER_DATA_PATH + '/incentive-report.xlsx', fileType: 'xlsx', showMenu: true,
        fail: () => this.setData({ error: name + '的 Excel 文件已保存，暂时无法打开' }) })
    })
  }
})
