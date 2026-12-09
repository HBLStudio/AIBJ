import { createHash } from 'node:crypto'
import ExcelJS from 'exceljs'
import { LABOR_LIST_EXPORT_FIELDS, type LaborListExportFieldId } from '../../shared/labor-list-export.js'
import type { mapLaborList } from './labor-workspace-map.js'
import {
  LaborListExportError, prepareLaborListExportImage,
  type LaborListExportImage, type LaborListExportImageData,
} from './labor-list-export-images.js'

export { LaborListExportError } from './labor-list-export-images.js'
export type LaborListExportRecord = ReturnType<typeof mapLaborList>
export type LaborListExportWorkbookOptions = {
  exportedAt: Date
  loadImage: (record: LaborListExportRecord, index: number) => Promise<LaborListExportImageData | null>
  // Caller supplies the full media identity, including access context. No URL inference.
  imageKey?: (record: LaborListExportRecord, index: number) => string
  maxBytes?: number
}
export type LaborListExportWorkbookResult = { buffer: Buffer; fileName: string; count: number }

const MAX_BYTES = 120 * 1024 * 1024
const dateFormat = 'yyyy-mm-dd hh:mm:ss'
const moneyFields = new Set(['finalAmount', 'purchaseCost', 'plateFee', 'finalPlateFee', 'sampleFee'])
const numberFields = new Set(['sequence', 'quantity', ...moneyFields])

// Same business labels as the list, including historical stored status names.
function contractStatus(value: string | null) {
  const status = value?.trim() || '未下发'
  return ({
    未下发: '未下发供应商', 已下发: '已下发供应商',
    已变更: '合同已变更', 已撤回: '撤回工费审核',
  } as Record<string, string>)[status] ?? status
}

function beijingExcelDate(value: string | null | undefined, index: number) {
  if (!value?.trim()) return null
  let text = value.trim().replace(' ', 'T')
  if (!/(Z|[+-]\d{2}(?::?\d{2})?)$/i.test(text)) text += '+08:00'
  else text = text.replace(/([+-]\d{2})$/, '$1:00')
  const time = Date.parse(text)
  if (!Number.isFinite(time)) throw new LaborListExportError('invalid_data', `第${index + 1}条工费的时间无效，已取消导出。`, index)
  // Excel serials have no timezone; store Beijing wall time as a numeric cell.
  return time / 86_400_000 + 25569 + 8 / 24
}

function numeric(value: string | number | null | undefined, index: number) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null
  const number = Number(value)
  if (!Number.isFinite(number)) throw new LaborListExportError('invalid_data', `第${index + 1}条工费的数值无效，已取消导出。`, index)
  return number
}

function quantity(value: string | null | undefined) {
  if (value == null || !value.trim()) return null
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return value
  const number = Number(value)
  return Number.isFinite(number) ? number : value
}

function cellValue(record: LaborListExportRecord, field: LaborListExportFieldId, index: number): string | number | null {
  switch (field) {
    case 'sequence': return index + 1
    case 'image': return null
    case 'materialStyle': return [record.material, record.style].map((part) => part?.trim()).filter(Boolean).join('·')
    case 'relatedQuoteId': return record.relatedQuoteBusinessId ?? record.relatedQuoteId
    case 'supplier': return record.supplierName
    case 'orderStatus': return contractStatus(record.contractStatus)
    case 'salesperson': return record.salesperson?.name ?? null
    case 'quoter': return record.quoter?.name ?? null
    case 'quantity': return quantity(record.quantity)
    case 'finalAmount': case 'purchaseCost': case 'plateFee': case 'finalPlateFee': case 'sampleFee':
      return numeric(record[field], index)
    case 'createdAt': case 'updatedAt': return beijingExcelDate(record[field], index)
    case 'recordId': return record.businessId || record.feishuRecordId || record.id
    case 'syncStatus': return ({ synced: '已同步', pending: '待同步', failed: '同步失败' } as Record<string, string>)[record.syncStatus] ?? '未知'
    default: return record[field] ?? null
  }
}

function lineCount(text: string, width: number) {
  const available = Math.max(1, width - 3)
  return text.split(/\r\n|\r|\n/).reduce((sum, line) => {
    const units = [...line].reduce((total, char) => total + (char.codePointAt(0)! > 255 ? 2 : 1), 0)
    return sum + Math.max(1, Math.ceil(units / available))
  }, 0)
}

function tooLarge(message = '全部工费的导出内容超过120 MB生成上限，请联系管理员核对处理。'): never {
  throw new LaborListExportError('too_large', message)
}

export async function createLaborListExportWorkbook(
  records: LaborListExportRecord[],
  options: LaborListExportWorkbookOptions,
): Promise<LaborListExportWorkbookResult> {
  const maxBytes = options.maxBytes ?? MAX_BYTES
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_BYTES) tooLarge('导出文件大小限制无效或超过120 MB。')
  if (records.length > 1_048_575) tooLarge('记录数超过 Excel 原生行数上限，已取消导出。')
  if (!Number.isFinite(options.exportedAt.getTime())) throw new LaborListExportError('invalid_data', '导出时间无效。')
  const workbook = new ExcelJS.Workbook()
  workbook.created = options.exportedAt
  workbook.modified = options.exportedAt
  const sheet = workbook.addWorksheet('工费全量列表', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 1, topLeftCell: 'B2' }],
  })
  sheet.columns = LABOR_LIST_EXPORT_FIELDS.map(({ id, width }) => ({
    key: id, width, style: {
      font: { name: '等线', size: 11 },
      alignment: { wrapText: true, vertical: 'top' as const },
      numFmt: id === 'finalAmount' ? '#,##0.000'
        : numberFields.has(id) ? (moneyFields.has(id) ? '#,##0.00' : '0.########')
        : id === 'createdAt' || id === 'updatedAt' ? dateFormat : '@',
    },
  }))
  const header = sheet.addRow(LABOR_LIST_EXPORT_FIELDS.map(({ label }) => label))
  header.font = { name: '等线', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } }
  header.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }
  header.height = 32
  sheet.autoFilter = `A1:${sheet.getColumn(LABOR_LIST_EXPORT_FIELDS.length).letter}${records.length + 1}`
  let contentBytes = 0
  for (const [index, record] of records.entries()) {
    let lines = 1
    const values = LABOR_LIST_EXPORT_FIELDS.map(({ id, width }) => {
      const value = cellValue(record, id, index)
      if (typeof value === 'string') {
        if (value.length > 32767) tooLarge(`第${index + 1}条工费的文字超过 Excel 单元格长度上限，已取消导出。`)
        lines = Math.max(lines, lineCount(value, width))
        contentBytes += Buffer.byteLength(value)
      } else contentBytes += 8
      return value === '' ? null : value
    })
    if (contentBytes > maxBytes) tooLarge()
    const row = sheet.addRow(values)
    // Row height only controls presentation; the cell and formula bar keep all text.
    row.height = Math.min(409, Math.max(30, lines * 15 + 12))
  }
  const cache = new Map<string, Promise<LaborListExportImage | null>>()
  const media = new Map<string, number>()
  const load = async (record: LaborListExportRecord, index: number) => {
    try {
      const key = options.imageKey?.(record, index)
      let pending = key ? cache.get(key) : undefined
      if (!pending) {
        pending = (async () => {
          const data = await options.loadImage(record, index)
          if (data === null) return null
          if (!data?.buffer?.length) throw new Error('image_unavailable')
          return prepareLaborListExportImage(data.buffer)
        })()
        if (key) cache.set(key, pending)
      }
      const image = await pending
      if (!image && record.image) throw new Error('image_unavailable')
      return image
    } catch {
      throw new LaborListExportError('image_failed', `第${index + 1}条工费的产品图无法读取或转换，已取消整个导出，请重试。`, index)
    }
  }
  // Only eight loads/conversions are in flight; drain each batch even on failure.
  for (let start = 0; start < records.length; start += 8) {
    const batch = await Promise.allSettled(records.slice(start, start + 8).map((record, offset) => load(record, start + offset)))
    const failure = batch.find((result) => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    for (const [offset, result] of batch.entries()) {
      if (result.status !== 'fulfilled' || !result.value) continue
      const image = result.value
      const hash = createHash('sha256').update(image.buffer).digest('hex')
      let imageId = media.get(hash)
      if (imageId === undefined) {
        contentBytes += image.buffer.length
        if (contentBytes > maxBytes) tooLarge()
        // ExcelJS declares its own legacy Buffer interface; runtime requires Node Buffer.
        imageId = workbook.addImage({ buffer: image.buffer as unknown as NonNullable<ExcelJS.Image['buffer']>, extension: 'jpeg' })
        media.set(hash, imageId)
      }
      const rowIndex = start + offset + 2
      sheet.getRow(rowIndex).height = Math.max(sheet.getRow(rowIndex).height ?? 30, image.height * 0.75 + 8)
      sheet.addImage(imageId, {
        tl: { col: 1.02, row: rowIndex - 1 + 0.02 },
        ext: { width: image.width, height: image.height }, editAs: 'oneCell',
      })
    }
  }
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer())
  if (buffer.length > maxBytes) tooLarge()
  const stamp = new Date(options.exportedAt.getTime() + 8 * 3_600_000).toISOString()
    .slice(0, 19).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1_')
  return { buffer, fileName: `工费全量列表_${stamp}.xlsx`, count: records.length }
}
