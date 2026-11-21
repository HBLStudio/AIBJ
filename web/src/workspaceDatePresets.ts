export type WorkspaceDatePreset =
  | 'custom'
  | 'today'
  | 'tomorrow'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'past_7_days'
  | 'next_7_days'
  | 'past_30_days'
  | 'next_30_days'

export const workspaceDatePresetOptions: { value: WorkspaceDatePreset; label: string }[] = [
  { value: 'custom', label: '具体日期' },
  { value: 'today', label: '今天' },
  { value: 'tomorrow', label: '明天' },
  { value: 'yesterday', label: '昨天' },
  { value: 'this_week', label: '本周' },
  { value: 'last_week', label: '上周' },
  { value: 'this_month', label: '本月' },
  { value: 'last_month', label: '上月' },
  { value: 'past_7_days', label: '过去 7 天' },
  { value: 'next_7_days', label: '未来 7 天' },
  { value: 'past_30_days', label: '过去 30 天' },
  { value: 'next_30_days', label: '未来 30 天' },
]

export function workspaceDateKey(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function dateFromKey(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return new Date(Number.NaN)
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
}

export function shiftWorkspaceDate(value: string, amount: number) {
  const date = dateFromKey(value)
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0, 10)
}

export function resolveWorkspaceDatePreset(preset: Exclude<WorkspaceDatePreset, 'custom'>, now = new Date()) {
  const today = workspaceDateKey(now)
  const single = (value: string) => ({ operator: 'equals' as const, values: [value] })
  const range = (start: string, end: string) => ({ operator: 'between' as const, values: [start, end] })
  const monthRange = (month: string) => {
    const [year, monthNumber] = month.split('-').map(Number)
    const start = `${year}-${String(monthNumber).padStart(2, '0')}-01`
    const lastDay = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate()
    return range(start, `${year}-${String(monthNumber).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`)
  }

  switch (preset) {
    case 'today': return single(today)
    case 'tomorrow': return single(shiftWorkspaceDate(today, 1))
    case 'yesterday': return single(shiftWorkspaceDate(today, -1))
    case 'this_week': {
      const weekday = dateFromKey(today).getUTCDay()
      const monday = shiftWorkspaceDate(today, weekday === 0 ? -6 : 1 - weekday)
      return range(monday, shiftWorkspaceDate(monday, 6))
    }
    case 'last_week': {
      const weekday = dateFromKey(today).getUTCDay()
      const monday = shiftWorkspaceDate(today, (weekday === 0 ? -6 : 1 - weekday) - 7)
      return range(monday, shiftWorkspaceDate(monday, 6))
    }
    case 'this_month': return monthRange(today.slice(0, 7))
    case 'last_month': {
      const firstOfMonth = `${today.slice(0, 7)}-01`
      return monthRange(shiftWorkspaceDate(firstOfMonth, -1).slice(0, 7))
    }
    case 'past_7_days': return range(shiftWorkspaceDate(today, -6), today)
    case 'next_7_days': return range(today, shiftWorkspaceDate(today, 6))
    case 'past_30_days': return range(shiftWorkspaceDate(today, -29), today)
    case 'next_30_days': return range(today, shiftWorkspaceDate(today, 29))
  }
}
