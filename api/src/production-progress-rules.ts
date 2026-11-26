const DAY = 86400000
export const PROGRESS_KEYWORDS = ['喷蜡出', '倒模好的铜胚', '倒模好的银胚'] as const
export function progressDate(now = new Date()) {
  if (!Number.isFinite(now.getTime())) throw new Error('progress_date_invalid')
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10)
}
export function validateProgressDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))
    || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error('progress_date_invalid')
  return date
}
export function progressDay(startedAt: Date | string, date: string) {
  validateProgressDate(date)
  return Math.round((Date.parse(date) - Date.parse(progressDate(new Date(startedAt)))) / DAY)
}
export function progressThreshold(type: string, requirements: string) {
  if (type !== '样品' && type !== '大货') return null
  return PROGRESS_KEYWORDS.some(word => requirements.includes(word)) ? 6 : type === '样品' ? 15 : 10
}
export function progressDue(type: string, requirements: string, days: number) {
  const threshold = progressThreshold(type, requirements)
  return threshold !== null && Number.isInteger(days) && days >= threshold
}
