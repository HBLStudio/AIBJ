import type { Pool } from 'pg'
import { convertSalePriceToRmb, normalizeSaleCurrency } from '../../shared/currencies.js'
import type { AssignmentDetailsInput } from '../../shared/production-assignment-details.js'
import { getSaleExchangeRate } from './exchange-rates.js'
export { assignmentDetailsSchema } from '../../shared/production-assignment-details.js'

const numberOrNull = (value: unknown) => value == null || value === '' ? null : Number(value)

export async function buildAssignmentDetailsPatch(input: AssignmentDetailsInput, previous: Record<string, unknown>, createdAt: Date, client: Pick<Pool, 'query'>) {
  const payload: Record<string, unknown> = {}
  const fields: Record<string, unknown> = {}
  for (const [key, label] of [['style', '款式'], ['material', '材质']] as const) {
    if (input[key] !== undefined) { payload[key] = input[key]; fields[label] = input[key] }
  }
  for (const [key, label] of [['gramWeight', '克重'], ['castingWeight', '倒模重量']] as const) {
    if (input[key] !== undefined) { payload[key] = numberOrNull(input[key]); fields[label] = payload[key] }
  }
  if (input.mabangOrder !== undefined) { payload.mabangOrder = input.mabangOrder; fields.马帮订单 = input.mabangOrder }
  if (input.remark !== undefined) { payload.remark = input.remark; fields.备注 = input.remark }
  if (input.quoteDetails !== undefined) { payload.quoteDetails = input.quoteDetails; fields.报价格明细 = input.quoteDetails }
  if (input.expectedQuantity !== undefined) { payload.expectedQuantity = numberOrNull(input.expectedQuantity); fields.预计大货数量 = payload.expectedQuantity }
  if (input.customerVersionFee !== undefined) { payload.customerVersionFee = numberOrNull(input.customerVersionFee); fields['收取客户的版费（RMB）'] = payload.customerVersionFee }
  if (input.salePrice !== undefined || input.saleCurrency !== undefined) {
    const salePrice = numberOrNull(input.salePrice === undefined ? previous.salePrice : input.salePrice)
    const saleCurrency = input.saleCurrency ?? normalizeSaleCurrency(previous.saleCurrency, previous.salePrice == null ? 'USD' : 'CNY')
    const unchanged = previous.salePrice !== undefined && salePrice === numberOrNull(previous.salePrice) && saleCurrency === previous.saleCurrency && (salePrice === null || typeof previous.saleExchangeRate === 'number')
    if (!unchanged) {
      const rate = salePrice === null ? null : await getSaleExchangeRate(client, saleCurrency, createdAt)
      Object.assign(payload, { salePrice, saleCurrency, saleExchangeRate: rate?.rateToRmb ?? null, saleExchangeRateMonth: rate?.month ?? null, salePriceRmb: rate ? convertSalePriceToRmb(salePrice!, rate.rateToRmb) : null })
      fields['售价（RMB）'] = payload.salePriceRmb
    }
  }
  return { payload, fields }
}
