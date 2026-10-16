const SHANGHAI = 'Asia/Shanghai'

function toDate(value: string | number | Date) {
  if (value instanceof Date) return value
  if (typeof value === 'number') return new Date(value)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (/^-?\d+$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric)) return new Date(numeric)
  }
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function formatBeijingDateTime(value: string | number | Date | null | undefined) {
  if (value == null || value === '') return ''
  if (typeof value === 'string' && !/^-?\d+$/.test(value.trim()) && Number.isNaN(Date.parse(value))) return value
  const date = toDate(value)
  if (!date || Number.isNaN(date.getTime())) return typeof value === 'string' ? value : ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

export function formatBeijingMonthDayTime(value: string | number | Date | null | undefined) {
  const formatted = formatBeijingDateTime(value)
  if (!formatted) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(formatted)
  if (!match) return formatted
  return `${match[2]}-${match[3]} ${match[4]}:${match[5]}`
}
