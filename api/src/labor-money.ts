export { LABOR_CONFIRMATION_AMOUNT_FIELDS } from './labor-fields.js'
import {
  LABOR_CONFIRMATION_AMOUNT_FIELDS,
  LABOR_FEISHU_PROJECTED_FIELDS,
  LABOR_FEISHU_PUT_FIELDS,
  LABOR_LOCAL_PAYLOAD_FIELDS,
  LABOR_REQUIREMENTS_FIELDS,
  LABOR_SKU_FIELDS,
  LABOR_OWNER_CONFIRMED_AT_FIELD,
} from './labor-fields.js'

const MAX_MONEY = 10 ** 16
const feishuPutKeys = new Set<string>([
  ...LABOR_FEISHU_PUT_FIELDS,
  ...LABOR_FEISHU_PROJECTED_FIELDS.filter((name) => name !== LABOR_OWNER_CONFIRMED_AT_FIELD),
])
const localPayloadKeys = new Set<string>([...LABOR_LOCAL_PAYLOAD_FIELDS, ...LABOR_REQUIREMENTS_FIELDS, ...LABOR_SKU_FIELDS])
const confirmationKeys = new Set<string>(LABOR_CONFIRMATION_AMOUNT_FIELDS)

function roundedLaborMoney(amount: number, places: number) {
  // Shift the existing exponent as well, so small numeric inputs never form "1e-7e3".
  const [coefficient, exponent = '0'] = amount.toString().split('e')
  const rounded = places === 3
    ? Number(`${Math.round(Number(`${coefficient}e${Number(exponent) + places}`))}e-${places}`)
    : Number(amount.toFixed(places))
  return Number.isFinite(rounded) && rounded < MAX_MONEY
    ? { ok: true as const, value: rounded }
    : { ok: false as const }
}

export function parseLaborMoney(value: unknown, places = 2): { ok: true; value: number | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value >= MAX_MONEY) return { ok: false }
    return roundedLaborMoney(value, places)
  }
  if (typeof value !== 'string') return { ok: false }
  const trimmed = value.trim()
  if (!trimmed) return { ok: true, value: null }
  const normalized = trimmed.replace(/,/g, '')
  const decimalPattern = places === 3 ? /^(?:0|[1-9]\d*)(?:\.\d+)?$/ : /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/
  if (!decimalPattern.test(normalized)) return { ok: false }
  const amount = Number(normalized)
  if (!Number.isFinite(amount) || amount < 0 || amount >= MAX_MONEY) return { ok: false }
  return roundedLaborMoney(amount, places)
}

export function moneyText(value: number | string | null | undefined) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  return text ? text : null
}

export function parseLaborConfirmationAmounts(fields: Record<string, string | number | null>) {
  const result: { finalPrice?: number | null; finalPlateFee?: number | null; sampleFee?: number | null } = {}
  if (Object.prototype.hasOwnProperty.call(fields, '最终价格')) {
    const parsed = parseLaborMoney(fields.最终价格, 3)
    if (!parsed.ok) return { ok: false as const, error: 'labor_final_price_invalid' }
    result.finalPrice = parsed.value
  }
  if (Object.prototype.hasOwnProperty.call(fields, '最终版费')) {
    const parsed = parseLaborMoney(fields.最终版费)
    if (!parsed.ok) return { ok: false as const, error: 'labor_final_plate_fee_invalid' }
    result.finalPlateFee = parsed.value
  }
  if (Object.prototype.hasOwnProperty.call(fields, '样品费')) {
    const parsed = parseLaborMoney(fields.样品费)
    if (!parsed.ok) return { ok: false as const, error: 'labor_sample_fee_invalid' }
    result.sampleFee = parsed.value
  }
  return { ok: true as const, ...result }
}

export function splitLaborSaveFields(input: Record<string, string | number | null>) {
  const feishuFields: Record<string, string | number | null> = {}
  const localPayloadFields: Record<string, string | number | null> = {}
  const localConfirmationFields: Record<string, string | number | null> = {}
  for (const [key, value] of Object.entries(input)) {
    if (confirmationKeys.has(key)) localConfirmationFields[key] = value
    else if (feishuPutKeys.has(key)) feishuFields[key] = value
    else if (localPayloadKeys.has(key)) localPayloadFields[key] = value
  }
  return { feishuFields, localPayloadFields, localConfirmationFields }
}
