import { isKGoldPlainChainCatalogQuote } from '../../shared/k-gold-plain-chain.js'
import { hasCastingWeight } from '../../shared/casting-rules.js'
import { calculateSemiFinishedWeight, isGoldMaterial, isSilverMaterial, parseStoredCalculation } from '../../shared/quote-calculation.js'
import { parseRecognitionResult } from '../../shared/recognition.js'
import { quoteCastingWeightValue } from '../../shared/quote-casting-weight.js'
import { recognizedQuoteQuantity } from '../../shared/quote-quantity.js'
import { GROUP_ALIASES, type QuoteDetailRow } from './quote-detail-rows.js'
import { quotePayloadFields } from './quote-payload.js'
import { normalizeQuoteImageMetadata, text } from './quote-store-formatters.js'
import { personName, quoteStatusLabels } from './quote-store-records.js'

export type QuoteExportImageRef = {
  quoteId?: string
  assetId?: string
  fileToken?: string
  extra?: string
  name?: string
}

export type QuoteExportSource = {
  quoteId?: string
  createdAt?: Date | string | null
  approvedAt?: Date | string | null
  status?: string | null
  salespersonName?: string | null
  quoterName?: string | null
  payload?: unknown
  detailRows?: QuoteDetailRow[]
  calculationInputs?: unknown
  calculationResult?: string | null
  quoterNote?: string | null
  images?: QuoteExportImageRef[]
}

export type QuoteExportRow = {
  salesperson: string
  inquiryDate: string
  sku: string
  orderType: string
  quantity: string
  productionRequirements: string
  quoteDetails: string
  status: string
  attachments: QuoteExportImageRef[]
}

export function meaningfulText(value: unknown): string {
  const content = text(value).trim()
  return !content || /^[-—]+$/.test(content) ? '' : content
}

export function firstMeaningful(...values: unknown[]) {
  return values.map(meaningfulText).find(Boolean) ?? ''
}

export function formatChinaDate(value: Date | string | number | null | undefined = new Date()) {
  if (value == null || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${byType.year}/${byType.month}/${byType.day}`
}

function parseNumber(value: unknown) {
  const match = meaningfulText(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  const number = match ? Number(match[0]) : NaN
  return Number.isFinite(number) ? number : null
}

export function formatEstimatedWeight(drawingWeight: unknown, semiFinishedWeight: unknown) {
  const weights = [drawingWeight, semiFinishedWeight].map(parseNumber).filter((value): value is number => value !== null)
  if (!weights.length) return ''
  return `${Math.round(weights.reduce((sum, value) => sum + value, 0) * 10000) / 10000}g`
}

type VersionFeeRow = {
  groupKey: string
  unitPrice?: string | null
  quantity?: string | null
  subtotal?: string | null
}

function isPlateFeeId(value: string) {
  return /^BF-\d+/i.test(value.trim())
}

function isPlateFeeRow(row: { groupKey: string }) {
  return (GROUP_ALIASES[row.groupKey] ?? row.groupKey) === '版费'
}

function numericVersionFee(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const fee = meaningfulText(value)
  if (!fee || isPlateFeeId(fee)) return null
  const amount = fee.replace(/元(?:不含样)?\s*$/, '').replace(/,/g, '').trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(amount)) return null
  const parsed = Number(amount)
  return Number.isFinite(parsed) ? parsed : null
}

function plateFeeTotalFromRows(rows: VersionFeeRow[] | undefined) {
  if (!rows?.length) return null
  const groupRows = rows.filter(isPlateFeeRow)
  if (!groupRows.length) return null
  return groupRows.reduce((sum, row) => {
    const subtotal = parseNumber(row.subtotal)
    if (subtotal != null) return sum + subtotal
    const unitPrice = parseNumber(row.unitPrice)
    if (unitPrice == null) return sum
    return sum + unitPrice * (parseNumber(row.quantity) ?? 1)
  }, 0)
}

export function resolveVersionFeeAmount(options: {
  fieldValue?: unknown
  breakdown?: unknown
  rows?: VersionFeeRow[]
}) {
  const fromRows = plateFeeTotalFromRows(options.rows)
  if (fromRows != null) return String(fromRows)
  const fromBreakdown = numericVersionFee(options.breakdown)
  if (fromBreakdown != null && fromBreakdown !== 0) return String(fromBreakdown)
  const fromField = numericVersionFee(options.fieldValue)
  return fromField == null ? '' : String(fromField)
}

export function formatVersionFee(value: unknown) {
  const fee = meaningfulText(value)
  if (!fee || isPlateFeeId(fee)) return '-'
  const amount = fee.replace(/元(?:不含样)?\s*$/, '').replace(/,/g, '').trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(amount)) return '-'
  return `${amount}元不含样`
}

function imageRefs(value: unknown, quoteId?: string): QuoteExportImageRef[] {
  return normalizeQuoteImageMetadata(value).flatMap((attachment, index) => {
    const assetId = text(attachment.asset_id).trim()
    const fileToken = text(attachment.file_token).trim()
    if (!assetId && !fileToken) return []
    const extra = text(attachment.extra).trim()
    return [{
      ...(quoteId ? { quoteId } : {}),
      ...(assetId ? { assetId } : {}),
      ...(fileToken ? { fileToken } : {}),
      ...(extra ? { extra } : {}),
      name: text(attachment.name) || `产品图片 ${index + 1}`,
    }]
  })
}

export function buildQuoteExportRow(source: QuoteExportSource): QuoteExportRow {
  const fields = quotePayloadFields(source.payload)
  const recognition = parseRecognitionResult(fields.识别结果) ?? {}
  const recognitionFields = { ...recognition }
  delete recognitionFields.版费
  delete recognitionFields.版费规则
  const calculation = parseStoredCalculation(source.calculationInputs)
  const calculationFields = calculation?.inputs.fields ?? {}
  const sourceFields = { ...recognitionFields, ...fields, ...calculationFields }
  const material = firstMeaningful(sourceFields.材质, sourceFields.金属材质)
  const currentWeight = quoteCastingWeightValue(fields)
  const drawingWeight = hasCastingWeight(material, firstMeaningful(sourceFields.款式))
    ? firstMeaningful(currentWeight === undefined ? quoteCastingWeightValue(calculationFields) : currentWeight) : ''
  const catalogQuote = isKGoldPlainChainCatalogQuote(sourceFields) || isKGoldPlainChainCatalogQuote(fields)
  const storedSemiFinished = catalogQuote ? '' : firstMeaningful(sourceFields.半成品重量)
  const derivedSemiFinished = catalogQuote || !calculation
    ? null
    : calculateSemiFinishedWeight(material, calculation.inputs.rows, sourceFields)
  const semiFinishedWeight = storedSemiFinished || (derivedSemiFinished ? String(derivedSemiFinished) : '')
  const weight = formatEstimatedWeight(drawingWeight, semiFinishedWeight)
  const purchaseCost = firstMeaningful(source.calculationResult, calculation?.result)
  const detailRows = Array.isArray(source.detailRows) ? source.detailRows : []
  const calculationRows = calculation?.inputs.rows ?? []
  const versionFeeRows = detailRows.some(isPlateFeeRow) ? detailRows : calculationRows
  const versionFee = resolveVersionFeeAmount({
    fieldValue: firstMeaningful(fields.版费, calculationFields.版费),
    breakdown: calculation?.breakdown.版费,
    rows: versionFeeRows,
  })
  const quoterNote = firstMeaningful(sourceFields.报价员备注, source.quoterNote)
  const quoteDetailLines: string[] = []
  if (isSilverMaterial(material)) quoteDetailLines.push(`银价：${firstMeaningful(sourceFields.银价) || '-'}`, `预估银重：${weight || '-'}`)
  else if (isGoldMaterial(material)) quoteDetailLines.push(`金价：${firstMeaningful(sourceFields.足金金价, sourceFields.金价) || '-'}`, `预估金重：${weight || '-'}`)
  quoteDetailLines.push(
    `采购成本：${purchaseCost || '-'}`,
    `版费：${formatVersionFee(versionFee)}`,
    `报价人：${firstMeaningful(source.quoterName, personName(fields.报价员), fields.报价员) || '-'}`,
    `报价日期：${formatChinaDate(source.approvedAt) || '-'}`,
    `报价员备注：${quoterNote || '-'}`,
  )
  return {
    salesperson: firstMeaningful(source.salespersonName, personName(fields.业务员), fields.业务员),
    inquiryDate: formatChinaDate(source.createdAt),
    sku: firstMeaningful(fields.SKU),
    orderType: '',
    quantity: firstMeaningful(
      fields.报价数量,
      calculationFields.报价数量,
      recognizedQuoteQuantity(recognition),
      fields.数量,
    ),
    productionRequirements: firstMeaningful(fields.产品描述),
    quoteDetails: quoteDetailLines.join('\n'),
    status: quoteStatusLabels[source.status ?? ''] || firstMeaningful(fields.业务状态) || '-',
    attachments: (source.images ?? imageRefs(fields.产品图片, source.quoteId)).map((image) => (
      source.quoteId && !image.quoteId ? { ...image, quoteId: source.quoteId } : image
    )),
  }
}
