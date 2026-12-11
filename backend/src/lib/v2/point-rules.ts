import { ensure, type State } from './model'

export const pointRuleDefaults = {
  checkinCreatePoints: 2,
  checkinScreenPoints: 3,
  incentiveCreatePoints: 0,
  lotteryCreatePoints: 0
}

export const toolPointActions = ['checkinCreate', 'checkinScreen', 'incentiveCreate', 'lotteryCreate'] as const
type Action = typeof toolPointActions[number]

export function pointRule(s: State, action: Action) {
  const key = `${action}Points` as const
  const stored = s.config[key]
  const price = Number.isSafeInteger(stored) && stored >= 0 ? stored : pointRuleDefaults[key]
  // Released clients still read enabled when showing the creation button.
  return { price, enabled: true }
}

export function confirmPointRule(s: State, action: Action, confirmed: unknown, code: string) {
  const { price } = pointRule(s, action)
  ensure(confirmed === price, `当前费用为 ${price} 点，请重新确认`, 409, code)
  return price
}
