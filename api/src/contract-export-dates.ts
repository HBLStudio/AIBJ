const SHANGHAI = 'Asia/Shanghai'

function chinaDateParts(value: Date = new Date()) {
  if (Number.isNaN(value.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value)
  return Object.fromEntries(parts.map((part) => [part.type, part.value])) as Record<string, string>
}

export function formatChinaDate(value: Date = new Date()) {
  const parts = chinaDateParts(value)
  return parts ? `${parts.year}/${parts.month}/${parts.day}` : ''
}

export function formatChinaShortDate(value: Date = new Date()) {
  const parts = chinaDateParts(value)
  return parts ? `${parts.year}-${Number(parts.month)}-${Number(parts.day)}` : ''
}

export function formatChinaDateTime(value: Date = new Date()) {
  const parts = chinaDateParts(value)
  if (!parts) return ''
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

export function formatChinaTimestamp(value: Date = new Date()) {
  return formatChinaDateTime(value).replace(/\D/g, '')
}

export function addChinaCalendarDays(value: Date, days: number) {
  const parts = chinaDateParts(value)
  if (!parts) return ''
  const date = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + days))
  return `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}-${date.getUTCDate()}`
}

const SUPPLIER_DUE_DAYS: Record<string, number> = {
  佳思不锈钢: 10,
  军盛白银: 25,
}

const DEFAULT_SUPPLIER_DUE_DAYS = 20

export function supplierDueDays(supplier: string, configuredDays?: number) {
  if (Number.isInteger(configuredDays) && configuredDays! > 0 && configuredDays! <= 3650) return configuredDays!
  return SUPPLIER_DUE_DAYS[supplier.trim()] ?? DEFAULT_SUPPLIER_DUE_DAYS
}

export function supplierDueDate(exportedAt: Date, supplier: string, configuredDays?: number) {
  return addChinaCalendarDays(exportedAt, supplierDueDays(supplier, configuredDays))
}

export function isContractSilverMaterial(material: string) {
  const value = material.trim()
  if (!value) return false
  return /银/.test(value) || /^S925/i.test(value)
}

export function templateSheetNameForMaterial(material: string) {
  return isContractSilverMaterial(material) ? '银' : '不锈钢和铜'
}

export function contractExportSheetKind(material: string): '银' | '非银' {
  return isContractSilverMaterial(material) ? '银' : '非银'
}

export function contractExportFileName(exportedAt: Date = new Date()) {
  return `供应商合同_${formatChinaTimestamp(exportedAt)}.xlsx`
}
