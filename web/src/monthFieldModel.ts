export function parseMonthValue(value: string) {
  if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(value)) return null
  return { year: Number(value.slice(0, 4)), month: Number(value.slice(5)) }
}

export function toMonthValue(year: number, month: number) {
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0')
}

export function currentShanghaiMonth(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).formatToParts(date)
  return parts.find((part) => part.type === 'year')!.value + '-' + parts.find((part) => part.type === 'month')!.value
}

export function shiftMonthValue(value: string, offset: number) {
  const parsed = parseMonthValue(value)
  if (!parsed) return value
  const index = Math.max(0, Math.min(9999 * 12 - 1, (parsed.year - 1) * 12 + parsed.month - 1 + offset))
  return toMonthValue(Math.floor(index / 12) + 1, index % 12 + 1)
}
