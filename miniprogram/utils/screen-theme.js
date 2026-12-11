function previewThemes(themes, base) {
  const origin = (base || '').replace(/\/$/, '')
  return (themes || []).map(theme => theme.preview && theme.preview.startsWith('/')
    ? { ...theme, preview: origin + theme.preview } : theme)
}

function confirmTheme(theme, balance, onShortfall) {
  if (!theme) throw new Error('大屏风格已更新，请刷新后重试')
  const points = theme.points || 0
  if (!points) return Promise.resolve(true)
  const content = Number.isFinite(balance)
    ? '本次需扣 ' + points + ' 点，当前余额 ' + balance + ' 点。同一项目只需解锁一次。'
    : '本次需扣 ' + points + ' 点。同一项目只需解锁一次。'
  if (Number.isFinite(balance) && balance < points) {
    onShortfall({price:points,balance})
    return Promise.resolve(false)
  }
  return new Promise(resolve => wx.showModal({ title: '解锁「' + theme.name + '」？', content,
    confirmText: '确认解锁', success: result => resolve(result.confirm), fail: () => resolve(false) }))
}

module.exports = { previewThemes, confirmTheme }
