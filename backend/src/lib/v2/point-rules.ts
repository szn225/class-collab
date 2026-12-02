import { ensure, type State } from './model'

// Preserve existing installations' prices. New paid actions require an explicit rule.
export const pointRuleDefaults = {
  checkinCreatePoints: 2, checkinCreateEnabled: true,
  checkinScreenPoints: 3, checkinScreenEnabled: true,
  incentiveCreatePoints: null, incentiveCreateEnabled: false
}

export const toolPointActions = ['checkinCreate', 'checkinScreen', 'incentiveCreate'] as const

type Action = 'checkinCreate' | 'checkinScreen' | 'incentiveCreate'

export function pointRule(s: State, action: Action) {
  const key = `${action}Points` as const
  const enabledKey = `${action}Enabled` as const
  const price = s.config[key] === undefined ? pointRuleDefaults[key] : s.config[key]
  const enabled = s.config[enabledKey] === undefined ? pointRuleDefaults[enabledKey] : s.config[enabledKey]
  return { price, enabled: enabled === true && Number.isSafeInteger(price) && price >= 0 }
}

export function confirmPointRule(s: State, action: Action, confirmed: unknown, code: string) {
  const { price, enabled } = pointRule(s, action)
  ensure(enabled, '此功能暂未开放，请联系管理员', 409, 'POINT_RULE_DISABLED')
  ensure(confirmed === price, `当前费用为 ${price} 点，请重新确认`, 409, code)
  return price as number
}
