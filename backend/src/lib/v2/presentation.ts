import { ensure, record, text, type Row, type State } from './model'

export const homeEntries = [
  { id: 'checkin', accountName: '签到项目', name: '签到统计助手', description: '现场签到　轻松统计', visible: true },
  { id: 'incentive', accountName: '积分活动', name: '积分激励小管家', description: '管理积分　激励参与', visible: true },
  { id: 'lottery', accountName: '抽奖活动', name: '现场抽奖助手', description: '现场抽奖　精彩呈现', visible: true },
  { id: 'article', accountName: '排版项目', name: 'AI排版管理', description: '收集素材，生成和排版文章', visible: false }
]

export const screenTools = ['checkin', 'incentive', 'lottery'] as const
type ScreenTool = typeof screenTools[number]
export type ScreenTheme = {
  id: string; name: string; description: string; enabled: boolean
  renderer: string; background: string; accent: string; preview?: string
  points?: number
}
export type ScreenEntitlements = { unlockedScreenThemes?: ScreenTheme[] }
export const incentiveBeastTheme: ScreenTheme = {
  id: 'beast', name: '灵兽觉醒', description: '灵兽养成与积分成长', enabled: true, renderer: 'beast',
  background: '', accent: '', preview: '/spirit-beasts/qinglong/04-growing.webp', points: 0
}
export const screenThemes: Record<ScreenTool, ScreenTheme[]> = {
  checkin: [{ id: 'galaxy', name: '星空签到', description: '实时签到星图', enabled: true, renderer: 'galaxy', background: '', accent: '' }],
  incentive: [{ id: 'classic', name: '经典风格', description: '', enabled: true, renderer: 'classic', background: '', accent: '' }, incentiveBeastTheme],
  lottery: [
    { id: 'galaxy', name: '星河抽奖', description: '蓝色星轨与金色揭晓', enabled: true, renderer: 'galaxy', background: '', accent: '' },
    { id: 'purple', name: '紫幕幸运', description: '紫色星幕与金色揭晓', enabled: true, renderer: 'purple', background: '', accent: '' }
  ]
}
export const screenRenderers: Record<ScreenTool, Record<string, string>> = {
  checkin: { galaxy: '星空签到' },
  incentive: { classic: '纯积分', beast: '灵兽养成', galaxy: '纯积分（兼容样式）' },
  lottery: { galaxy: '星河抽奖', purple: '紫幕幸运' }
}
export function isScreenPreviewPath(path: string) {
  return path === incentiveBeastTheme.preview || /^\/api\/screen-preview\/[a-f0-9]{64}$/.test(path) ||
    /^\/screen-assets\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:png|jpg|jpeg|webp)$/i.test(path)
}

export const presentationDefaults = { homeEntries, screenThemes }

export function homeEntrySettings(s: State) {
  const entries: Row[] = s.config.homeEntries ?? []
  return homeEntries.map(base => ({ ...base, ...entries.find(row => row.id === base.id) }))
}

export function validateHomeEntries(value: unknown) {
  ensure(Array.isArray(value), '首页入口清单不完整')
  // 管理台旧标签页可能仍提交已下线的成绩入口。
  const rows = value.filter(item => item?.id !== 'grades')
  ensure(rows.length === homeEntries.length, '首页入口清单不完整')
  return homeEntries.map(base => {
    const row = rows.find(item => item?.id === base.id)
    ensure(row && typeof row.visible === 'boolean', '首页入口标识或显示状态无效')
    return { id: base.id, accountName: text(row.accountName ?? base.accountName, 4, true),
      name: text(row.name, 24, true), description: text(row.description, 48), visible: row.visible }
  })
}

export function validateScreenThemes(value: unknown, previous?: Record<ScreenTool, ScreenTheme[]>) {
  ensure(value && typeof value === 'object' && !Array.isArray(value), '大屏风格格式无效')
  const config = value as Row
  return Object.fromEntries(screenTools.map(tool => {
    const rows = config[tool]
    ensure(Array.isArray(rows) && rows.length <= 24, '每个工具最多配置 24 个大屏风格')
    const ids = new Set<string>()
    const cleaned = rows.map(row => {
      ensure(row && typeof row.id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(row.id) &&
        !ids.has(row.id) && typeof row.renderer === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(row.renderer) &&
        typeof row.enabled === 'boolean', '风格标识、网页样式标识或启用状态无效')
      ids.add(row.id)
      const background = text(row.background, 7), accent = text(row.accent, 7)
      const preview = text(row.preview, 200)
      ensure(!preview || isScreenPreviewPath(preview), '请上传缩略图或填写有效的站内图片地址')
      ensure([background, accent].every(color => !color || /^#[0-9a-f]{6}$/i.test(color)), '颜色须使用六位十六进制，例如 #092235')
      const points = row.points ?? 0
      ensure(Number.isSafeInteger(points) && points >= 0 && points <= 1000000, '风格点数须为 0–1000000 的整数')
      const basic = row.id === screenThemes[tool][0].id
      ensure(Object.hasOwn(screenRenderers[tool], row.renderer) ||
        previous?.[tool]?.some(theme => theme.id === row.id && theme.renderer === row.renderer), '请选择该模块已支持的大屏样式')
      ensure(!basic || row.renderer === screenThemes[tool][0].renderer, '基础方案固定使用默认样式')
      ensure(tool !== 'incentive' || row.id !== incentiveBeastTheme.id || row.renderer === 'beast', '灵兽觉醒方案固定使用灵兽养成样式')
      return { id: row.id, name: text(row.name, 24, true), description: text(row.description, 48),
        enabled: basic || row.enabled, points: basic ? 0 : points, renderer: row.renderer, background, accent, ...(preview ? { preview } : {}) }
    })
    return [tool, cleaned]
  }))
}

export function baseTheme(s: State, tool: ScreenTool): ScreenTheme {
  const base = screenThemes[tool][0]
  const configured = s.config.screenThemes?.[tool]?.find((theme: ScreenTheme) => theme.id === base.id)
  return { ...base, ...configured, renderer: base.renderer, enabled: true, points: 0 }
}

export function themeCatalog(s: State, tool: ScreenTool): ScreenTheme[] {
  const base = baseTheme(s, tool)
  const configured: ScreenTheme[] = s.config.screenThemes?.[tool] ?? screenThemes[tool]
  const options = configured.filter(theme => theme.id !== base.id)
  if (tool === 'incentive' && !options.some(theme => theme.id === incentiveBeastTheme.id)) options.unshift(incentiveBeastTheme)
  return [base, ...options.map(theme => ({ ...theme, points: theme.points ?? 0 }))]
}

function entitlements(project: ScreenEntitlements, selected?: ScreenTheme) {
  const owned = new Map((project.unlockedScreenThemes ?? []).map(theme => [theme.id, theme]))
  if (selected && !owned.has(selected.id)) owned.set(selected.id, selected)
  return owned
}

export function themeOptions(s: State, tool: ScreenTool, selected: ScreenTheme, project: ScreenEntitlements) {
  const owned = entitlements(project, selected)
  const options = new Map(themeCatalog(s, tool).filter(theme => theme.enabled).map(theme => [theme.id, theme]))
  for (const [id, theme] of owned) if (!options.has(id)) options.set(id, theme)
  return [...options.values()].map(theme => ({ ...theme, points: owned.has(theme.id) ? 0 : theme.points ?? 0,
    basic: theme.id === screenThemes[tool][0].id, unlocked: owned.has(theme.id), selected: theme.id === selected.id }))
}

export function chooseScreenTheme(s: State, tool: ScreenTool, project: ScreenEntitlements & { id: string },
  user: Row, selected: ScreenTheme | undefined, body: Row, now: number): ScreenTheme {
  const catalog = themeCatalog(s, tool)
  const owned = entitlements(project, selected)
  const prior = owned.get(body.theme)
  const offered = catalog.find(theme => theme.id === body.theme && theme.enabled)
  const theme = body.theme === catalog[0].id ? catalog[0] : prior ?? offered
  ensure(theme, '大屏风格已调整，请刷新后重新选择', 400, 'SCREEN_THEME_UNAVAILABLE')
  if (!prior) {
    const points = theme.points ?? 0
    ensure((body.confirmPrice ?? 0) === points, '风格价格已变化，请刷新后确认', 409, 'SCREEN_THEME_PRICE')
    ensure(user.balance >= points, '点数不足，无法解锁该风格', 409, 'SCREEN_THEME_BALANCE')
    if (points) record(s, user, -points, 0, 'screen_theme_unlock', [tool, project.id, theme.id].join(':'), now, '解锁大屏风格：' + theme.name)
  }
  owned.set(theme.id, { ...theme })
  project.unlockedScreenThemes = [...owned.values()]
  return { ...theme }
}
