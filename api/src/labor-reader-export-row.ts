import { roundDecimal } from '../../shared/decimal.js'
import { laborFeeTotalAmount, laborFeeTotalItems } from '../../shared/labor-fee-total.js'
import { isSilverMaterial, type QuoteCalculation, type QuoteCalculationRow } from '../../shared/quote-calculation.js'
import { GROUP_ALIASES } from './quote-detail-rows.js'
import { fieldDisplayTime, payloadFieldText } from './new-quote-fields.js'
import {
  laborOrderQuantity,
  laborQuotePriceDetails,
  numericOrNull,
  payloadNumber,
  quoteInfoEstimatedCost,
  quoteInfoPurchaseCost,
  type RelatedQuoteSnapshot,
} from './labor-workspace-map.js'
import { formatChinaDate } from './quote-export-row.js'
import type { LaborImageDownloadRef } from './labor-image-download-context.js'

export type LaborReaderExportImageRef = LaborImageDownloadRef

export type LaborReaderExportRow = {
  sequence: number
  orderDate: string
  supplier: string
  sku: string
  productionRequirements: string
  quantity: number | string | ''
  laborFee: number | null
  supplierPlateFee: number | null
  note: string
  estimatedLaborFee: number | null
  businessCost: number | null
  totalCost: number | null
  copperWeight: number | null
  silverNoCasting: number | null
  silverWeight: number | null
  castingFee: number | null
  waxSettingQty: number | null
  handSettingQty: number | null
  polishing: number | null
  plating: number | null
  welding: number | null
  otherFee: number | null
  chain: number | null
  profit: number | null
  stoneFee: number | null
  salesPrice: number | null
  customerPlateFee: number | null
  quoteInfo: string
  quoteCost: number | null
  attachments: LaborReaderExportImageRef[]
}

export type LaborReaderExportSource = {
  sequence: number
  createdAt?: Date | string | null
  supplierName?: string | null
  finalPrice?: number | string | null
  finalPlateFee?: number | string | null
  legacyLaborId?: string | null
  quoterName?: string | null
  fields: Record<string, unknown>
  related?: RelatedQuoteSnapshot | null
  calculation: QuoteCalculation | null
  attachments: LaborReaderExportImageRef[]
}

function relatedFields(related?: RelatedQuoteSnapshot | null) {
  const payload = related?.payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const record = payload as { fields?: unknown }
  return record.fields && typeof record.fields === 'object' && !Array.isArray(record.fields)
    ? record.fields as Record<string, unknown>
    : {}
}

function fieldNumber(fields: Record<string, unknown>, related: Record<string, unknown>, key: string) {
  return payloadNumber(fields[key]) ?? payloadNumber(related[key])
}

function parseQuantity(value: string | null | undefined): number | string | '' {
  if (!value) return ''
  const parsed = payloadNumber(value)
  return parsed ?? value
}

export function laborReaderBusinessCost(totalCost: number | null) {
  if (totalCost == null || !Number.isFinite(totalCost)) return null
  if (totalCost < 100) return roundDecimal(totalCost * 1.02)
  if (totalCost < 200) return roundDecimal(totalCost * 1.015)
  return roundDecimal(totalCost)
}

export function laborReaderEstimatedLaborFee(calculation: QuoteCalculation | null) {
  if (!calculation) return null
  const zircon = laborFeeTotalItems(calculation).find((item) => item.key === '石头成本')?.amount ?? 0
  const pearl = roundDecimal(Number(calculation.breakdown.珍珠费 ?? 0))
  return roundDecimal(laborFeeTotalAmount(calculation) - zircon + pearl)
}

function settingMethodText(row: QuoteCalculationRow) {
  return [
    payloadFieldText(row.fieldValues?.镶石方式),
    payloadFieldText(row.referenceSnapshot?.fields?.镶石方式),
    row.auxiliaryInfo,
  ].filter(Boolean).join(' ')
}

export function laborReaderSettingQuantities(rows: QuoteCalculationRow[] | undefined) {
  let wax: number | null = null
  let hand: number | null = null
  for (const row of rows ?? []) {
    const group = GROUP_ALIASES[row.groupKey] ?? row.groupKey
    if (group !== '镶工费') continue
    const quantity = payloadNumber(row.quantity ?? row.fieldValues?.quantity)
    if (quantity == null) continue
    const method = settingMethodText(row)
    if (method.includes('蜡镶')) wax = roundDecimal((wax ?? 0) + quantity)
    if (method.includes('手镶')) hand = roundDecimal((hand ?? 0) + quantity)
  }
  return { waxSettingQty: wax, handSettingQty: hand }
}

function calculationNumber(calculation: QuoteCalculation | null, value: number | undefined) {
  if (!calculation) return null
  return roundDecimal(Number(value ?? 0))
}

function weightNumber(value: unknown) {
  const parsed = payloadNumber(value)
  return parsed == null ? null : roundDecimal(parsed)
}

function materialWeights(material: string, fields: Record<string, unknown>, calculation: QuoteCalculation | null) {
  const calcFields = calculation?.inputs.fields ?? {}
  const castingWeight = weightNumber(calcFields.倒模重量) ?? weightNumber(fields.倒模重量)
  const semiFinishedWeight = weightNumber(calcFields.半成品重量) ?? weightNumber(fields.半成品重量)
  if (/铜/.test(material)) {
    const copper = [castingWeight, semiFinishedWeight].filter((value): value is number => value != null)
    return {
      copperWeight: copper.length ? roundDecimal(copper.reduce((sum, value) => sum + value, 0)) : null,
      silverNoCasting: null,
      silverWeight: null,
    }
  }
  if (isSilverMaterial(material)) {
    return { copperWeight: null, silverNoCasting: semiFinishedWeight, silverWeight: castingWeight }
  }
  return { copperWeight: null, silverNoCasting: null, silverWeight: null }
}

function quoteEstimatedCost(
  quoteInfo: string,
  fields: Record<string, unknown>,
  related: RelatedQuoteSnapshot | null | undefined,
) {
  return quoteInfoEstimatedCost(fields.报价信息)
    ?? quoteInfoEstimatedCost(quoteInfo)
    ?? quoteInfoPurchaseCost(quoteInfo)
    ?? quoteInfoPurchaseCost(fields.报价信息)
    ?? numericOrNull(related?.final_amount)
}

function joinedNotes(fields: Record<string, unknown>) {
  return [fields.业务备注, fields.报价备注, fields.跟单备注].map(payloadFieldText).filter(Boolean).join('\n')
}

export function buildLaborReaderExportRow(source: LaborReaderExportSource): LaborReaderExportRow {
  const fields = source.fields
  const related = relatedFields(source.related)
  const calculation = source.calculation
  const material = payloadFieldText(fields.材质) || payloadFieldText(calculation?.inputs.fields.材质) || ''
  const settings = laborReaderSettingQuantities(calculation?.inputs.rows)
  const totalCost = calculation ? roundDecimal(calculation.subtotal) : null
  const weights = materialWeights(material, { ...related, ...fields, ...calculation?.inputs.fields }, calculation)
  const quoteInfo = laborQuotePriceDetails(source.related, payloadFieldText(fields.报价信息), source.quoterName) ?? ''
  return {
    sequence: source.sequence,
    orderDate: formatChinaDate(fieldDisplayTime(fields.老板已确认的时间) || source.createdAt),
    supplier: payloadFieldText(fields.修改供应商) || source.supplierName || '',
    sku: payloadFieldText(fields.SKU) || '',
    productionRequirements: payloadFieldText(fields.生产要求) || '',
    quantity: parseQuantity(laborOrderQuantity(fields)),
    laborFee: numericOrNull(source.finalPrice) ?? payloadNumber(fields.工费),
    supplierPlateFee: source.legacyLaborId ? numericOrNull(source.finalPlateFee) : numericOrNull(source.finalPlateFee) ?? payloadNumber(fields.给供应商的版费),
    note: joinedNotes(fields),
    estimatedLaborFee: laborReaderEstimatedLaborFee(calculation),
    businessCost: laborReaderBusinessCost(totalCost),
    totalCost,
    ...weights,
    castingFee: calculationNumber(calculation, calculation?.breakdown.倒模费),
    waxSettingQty: settings.waxSettingQty,
    handSettingQty: settings.handSettingQty,
    polishing: calculationNumber(calculation, calculation?.breakdown.执抛费),
    plating: calculationNumber(calculation, calculation?.totals.电镀费合计),
    welding: calculationNumber(calculation, calculation?.breakdown.焊接费),
    otherFee: calculationNumber(calculation, calculation?.breakdown.其他费),
    chain: calculationNumber(calculation, calculation?.breakdown.半成品工费),
    profit: calculationNumber(calculation, calculation?.breakdown.利润),
    stoneFee: calculationNumber(calculation, calculation?.breakdown.石头成本),
    salesPrice: fieldNumber(fields, related, '销售价格'),
    customerPlateFee: fieldNumber(fields, related, '业务报给客户的版费'),
    quoteInfo,
    quoteCost: quoteEstimatedCost(quoteInfo, fields, source.related),
    attachments: source.attachments,
  }
}
