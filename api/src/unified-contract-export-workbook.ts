import ExcelJS, { type Media, type WorksheetModel } from 'exceljs'
import { contractExportFileName } from './contract-export-dates.js'
import {
  createSupplierContractWorkbook,
  type ContractExportImage,
  type ContractExportImageRef,
  type ContractExportRecord,
} from './contract-export-workbook.js'
import {
  createPurchaseWorkbook,
  type PurchaseExportRecord,
} from './purchase-export-workbook.js'

type WorkbookResult = { buffer: Buffer; fileName: string }
type RowModelForMerge = {
  cells?: Array<{ type?: number; master?: string; [key: string]: unknown }>
  [key: string]: unknown
}
type WorksheetModelWithMedia = Omit<WorksheetModel, 'media'> & {
  media: Array<{ imageId?: number; [key: string]: unknown }>
  merges?: string[]
  mergeCells?: string[]
  rows?: RowModelForMerge[]
}
type WorkbookModelForMerge = {
  worksheets: WorksheetModelWithMedia[]
  sheets: WorksheetModelWithMedia[]
  media: Media[]
}

function normalizeWorksheetModelForMerge(worksheet: WorksheetModelWithMedia): WorksheetModelWithMedia {
  // ExcelJS exports merges as `merges` in get model(), while set model() reads `mergeCells`
  // and expects slave cells to be Null before mergeCellsWithoutStyle() re-links them.
  const mergeCells = worksheet.mergeCells ?? worksheet.merges ?? []
  return {
    ...worksheet,
    mergeCells,
    rows: (worksheet.rows ?? []).map((row) => ({
      ...row,
      cells: (row.cells ?? []).map((cell) => (
        cell.type === ExcelJS.ValueType.Merge
          ? { ...cell, type: ExcelJS.ValueType.Null, master: undefined }
          : cell
      )),
    })),
  }
}

function uniqueWorksheetName(candidate: string, usedNames: Set<string>) {
  const base = candidate.trim() || '供应商合同'
  let name = base.slice(0, 31)
  let suffix = 2
  while (usedNames.has(name.toLowerCase())) {
    const marker = `-${suffix}`
    name = `${base.slice(0, Math.max(1, 31 - marker.length))}${marker}`
    suffix += 1
  }
  usedNames.add(name.toLowerCase())
  return name
}

function appendWorksheetModels(target: ExcelJS.Workbook, source: ExcelJS.Workbook) {
  const targetModel = target.model as unknown as WorkbookModelForMerge
  const sourceModel = source.model as unknown as WorkbookModelForMerge
  const mediaOffset = targetModel.media.length
  const usedNames = new Set(target.worksheets.map((sheet) => sheet.name.toLowerCase()))
  const nextId = targetModel.worksheets.reduce((max, sheet) => Math.max(max, Number(sheet.id) || 0), 0) + 1
  const appended = sourceModel.worksheets.map((worksheet, index) => ({
    ...normalizeWorksheetModelForMerge(worksheet),
    id: nextId + index,
    name: uniqueWorksheetName(worksheet.name, usedNames),
    media: (worksheet.media ?? []).map((medium: { imageId?: number }) => ({
      ...medium,
      ...(typeof medium.imageId === 'number' ? { imageId: medium.imageId + mediaOffset } : {}),
    })),
  }))
  const mergedWorksheets = [...targetModel.worksheets.map(normalizeWorksheetModelForMerge), ...appended]
  targetModel.worksheets = mergedWorksheets
  targetModel.sheets = mergedWorksheets
  targetModel.media = [...targetModel.media, ...sourceModel.media]
  target.model = targetModel as unknown as typeof target.model
}

async function loadWorkbook(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as never)
  return workbook
}

export async function createUnifiedSupplierContractWorkbook(
  supplierRecords: ContractExportRecord[],
  purchaseRecords: PurchaseExportRecord[],
  options: {
    exportedAt?: Date
    loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>
    includeImages?: boolean
    createSupplierWorkbook?: typeof createSupplierContractWorkbook
    createPurchaseWorkbook?: typeof createPurchaseWorkbook
  },
): Promise<WorkbookResult> {
  if (!supplierRecords.length && !purchaseRecords.length) throw new Error('contract_export_empty')
  const exportedAt = options.exportedAt instanceof Date ? options.exportedAt : new Date()
  const outputs: Buffer[] = []
  if (supplierRecords.length) {
    const result = await (options.createSupplierWorkbook ?? createSupplierContractWorkbook)(supplierRecords, {
      exportedAt,
      loadImage: options.loadImage,
      includeImages: options.includeImages,
    })
    outputs.push(result.buffer)
  }
  if (purchaseRecords.length) {
    const result = await (options.createPurchaseWorkbook ?? createPurchaseWorkbook)(purchaseRecords, {
      exportedAt,
      loadImage: options.loadImage,
      includeImages: options.includeImages,
    })
    outputs.push(result.buffer)
  }
  if (outputs.length === 1) {
    return { buffer: outputs[0]!, fileName: contractExportFileName(exportedAt) }
  }
  const merged = await loadWorkbook(outputs[0]!)
  const purchaseWorkbook = await loadWorkbook(outputs[1]!)
  appendWorksheetModels(merged, purchaseWorkbook)
  const buffer = await merged.xlsx.writeBuffer()
  return { buffer: Buffer.from(buffer), fileName: contractExportFileName(exportedAt) }
}
