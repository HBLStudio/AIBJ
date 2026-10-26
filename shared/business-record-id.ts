export const BUSINESS_RECORD_PREFIXES = { quotation: 'BJ', production: 'SC', labor: 'GF', contract: 'HT' } as const
export type BusinessRecordModule = keyof typeof BUSINESS_RECORD_PREFIXES

export function businessRecordDate(value: Date | string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) throw new Error('business_record_date_invalid')
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)!.value).join('')
}

export function formatBusinessRecordId(module: BusinessRecordModule, value: Date | string, serial: number) {
  if (!Number.isInteger(serial) || serial < 1 || serial > 9999) throw new Error('business_record_serial_invalid')
  return `${BUSINESS_RECORD_PREFIXES[module]}${businessRecordDate(value)}${String(serial).padStart(4, '0')}`
}

export function businessRecordModule(value: unknown): BusinessRecordModule | null {
  if (typeof value !== 'string') return null
  const match = /^(BJ|SC|GF|HT)(\d{4})(\d{2})(\d{2})(\d{4})$/.exec(value)
  if (!match || match[5] === '0000') return null
  const [, prefix, year, month, day] = match
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== `${year}-${month}-${day}`) return null
  return (Object.keys(BUSINESS_RECORD_PREFIXES) as BusinessRecordModule[]).find((module) => BUSINESS_RECORD_PREFIXES[module] === prefix) ?? null
}
