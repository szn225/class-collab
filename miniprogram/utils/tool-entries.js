const articlePage = '/pages/co-create/index'

let cachedScope
let cachedEntries = {}
let cachedAt = 0
let requestSequence = 0
const toolIds = new Set(['checkin', 'incentive', 'lottery', 'article'])

async function refreshToolEntries(page, call) {
  const scope = getApp().globalData.baseUrl
  const paint = entries => {
    if (page.data.entries !== entries) page.setData({ entries })
  }
  if (cachedScope === scope) {
    paint(cachedEntries)
    if (Date.now() - cachedAt < 15000) return
  } else if (Object.keys(page.data.entries ?? {}).length) {
    paint({})
  }
  const sequence = ++requestSequence
  page.entryRequest = sequence
  try {
    const { entries } = await call('public.home.entries', { formatVersion: 2 })
    if (!Array.isArray(entries)) return
    const byId = Object.fromEntries(entries.filter(entry => toolIds.has(entry.id)).map(entry => [entry.id, entry]))
    if (sequence === requestSequence) {
      cachedScope = scope
      cachedEntries = byId
      cachedAt = Date.now()
    }
    if (sequence === page.entryRequest && scope === getApp().globalData.baseUrl) paint(byId)
  } catch {}
}

module.exports = { articlePage, refreshToolEntries }
