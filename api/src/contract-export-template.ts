import ExcelJS from 'exceljs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveRepoRoot } from '../../shared/config.js'
import {
contractExportSheetKind
} from './contract-export-dates.js'


export function cellText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim()
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join('、')
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return cellText(record.text ?? record.name ?? record.value ?? record.result ?? record.richText)
  }
  return String(value).trim()
}


export function resolveContractTemplatePath() {
  const primary = path.join(resolveRepoRoot(), 'api', 'assets', '发单模板.xlsx')
  if (fs.existsSync(primary)) return primary
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', '发单模板.xlsx')
}


export function copy<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T
}


export function findTotalRowNumber(worksheet: ExcelJS.Worksheet, dataRow: number, fallback: number) {
  for (let rowNumber = dataRow; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber)
    let found = false
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (cellText(cell.value).startsWith('合计')) found = true
    })
    if (found) return rowNumber
  }
  return fallback
}


export function cloneTemplateSheet(workbook: ExcelJS.Workbook, source: ExcelJS.Worksheet, name: string) {
  const target = workbook.addWorksheet(name, { properties: copy(source.properties), pageSetup: copy(source.pageSetup), views: copy(source.views) })
  for (let column = 1; column <= source.columnCount; column += 1) {
    const sourceColumn = source.getColumn(column)
    const targetColumn = target.getColumn(column)
    targetColumn.width = sourceColumn.width
    targetColumn.hidden = sourceColumn.hidden
  }
  for (let row = 1; row <= source.rowCount; row += 1) {
    const sourceRow = source.getRow(row)
    const targetRow = target.getRow(row)
    targetRow.height = sourceRow.height
    targetRow.hidden = sourceRow.hidden
    for (let column = 1; column <= source.columnCount; column += 1) {
      const sourceCell = sourceRow.getCell(column)
      const targetCell = targetRow.getCell(column)
      targetCell.value = copy(sourceCell.value)
      targetCell.style = copy(sourceCell.style)
    }
  }
  const merges = (source.model as { merges?: string[] } | undefined)?.merges ?? []
  for (const mergedRange of merges) target.mergeCells(mergedRange)
  return target
}


export function templateLayout(worksheet: ExcelJS.Worksheet) {
  let headerRow = 0
  for (let rowNumber = 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const values = worksheet.getRow(rowNumber).values
    const hasSequenceHeader = Array.isArray(values) && values.some((value) => cellText(value) === '序号')
    if (hasSequenceHeader) {
      headerRow = rowNumber
      break
    }
  }
  if (!headerRow) throw new Error('contract_template_missing')
  const dataRow = headerRow + 1
  let totalRow = 0
  for (let rowNumber = dataRow; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    if (cellText(worksheet.getRow(rowNumber).getCell(1).value) === '合计：') {
      totalRow = rowNumber
      break
    }
  }
  const templateDataRows = totalRow > dataRow ? totalRow - dataRow : 1
  return { headerRow, dataRow, templateDataRows }
}


export function headerColumns(worksheet: ExcelJS.Worksheet, headerRow: number) {
  const columns = new Map<string, number>()
  worksheet.getRow(headerRow).eachCell({ includeEmpty: true }, (cell, column) => {
    const header = cellText(cell.value)
    if (header) columns.set(header, column)
  })
  return columns
}

export const SUPPLIER_NOTES_EXPORT_HEADER = '供应商备注汇总'
export const SAMPLE_FEE_EXPORT_HEADER = '样品费'
export const CONTRACT_EXPORT_MATCH_CODE_HEADER = '匹配码'

export function ensureHiddenMatchCodeColumn(
  worksheet: ExcelJS.Worksheet,
  headerRow: number,
  columns: Map<string, number>,
) {
  const existing = columns.get(CONTRACT_EXPORT_MATCH_CODE_HEADER)
  if (existing) {
    const column = worksheet.getColumn(existing)
    column.hidden = true
    column.numFmt = '@'
    return existing
  }
  // Keep one completely empty visible spacer column between the contract table
  // and the hidden match-code column so Ctrl+A / CurrentRegion stops at the table.
  const columnIndex = Math.max(worksheet.columnCount, ...columns.values(), 1) + 2
  worksheet.getCell(headerRow, columnIndex).value = CONTRACT_EXPORT_MATCH_CODE_HEADER
  const column = worksheet.getColumn(columnIndex)
  column.width = 20
  column.numFmt = '@'
  column.hidden = true
  columns.set(CONTRACT_EXPORT_MATCH_CODE_HEADER, columnIndex)
  return columnIndex
}

export function isContractExportMatchCodeSpacerColumn(worksheet: ExcelJS.Worksheet, column: number) {
  if (column < 1 || worksheet.getColumn(column).hidden) return false
  const nextColumn = column + 1
  if (nextColumn > worksheet.columnCount || !worksheet.getColumn(nextColumn).hidden) return false
  let nextHasMatchCodeHeader = false
  for (let rowNumber = 1; rowNumber <= Math.min(worksheet.rowCount, 5); rowNumber += 1) {
    if (cellText(worksheet.getRow(rowNumber).getCell(nextColumn).value) === CONTRACT_EXPORT_MATCH_CODE_HEADER) {
      nextHasMatchCodeHeader = true
      break
    }
  }
  if (!nextHasMatchCodeHeader) return false
  for (let rowNumber = 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const value = worksheet.getRow(rowNumber).getCell(column).value
    if (value != null && String(value).trim() !== '') return false
  }
  return true
}

export function supplierExportHeaderColumns(worksheet: ExcelJS.Worksheet, headerRow: number) {
  worksheet.getRow(headerRow).eachCell((cell) => {
    const text = cellText(cell.value)
    if (text === '备注') cell.value = SUPPLIER_NOTES_EXPORT_HEADER
    else if (text === '供应商截图') cell.value = SAMPLE_FEE_EXPORT_HEADER
  })
  return headerColumns(worksheet, headerRow)
}


export const CONTRACT_EXPORT_FONT_NAME = '微软雅黑'

export const CONTRACT_EXPORT_TITLE_FONT_SIZE = 14

export const CONTRACT_EXPORT_BODY_FONT_SIZE = 12

export const CONTRACT_EXPORT_TITLE_ROW_COUNT = 3

export const CONTRACT_EXPORT_FONT_CHARSET = 134


export function withContractExportFont(font: Partial<ExcelJS.Font> | undefined, size: number): Partial<ExcelJS.Font> {
  const next: Partial<ExcelJS.Font> = { ...(font ?? {}) }
  next.name = CONTRACT_EXPORT_FONT_NAME
  next.charset = CONTRACT_EXPORT_FONT_CHARSET
  next.size = size
  delete next.scheme
  return next
}


export function contractExportFontSizeForRow(rowNumber: number) {
  return rowNumber <= CONTRACT_EXPORT_TITLE_ROW_COUNT ? CONTRACT_EXPORT_TITLE_FONT_SIZE : CONTRACT_EXPORT_BODY_FONT_SIZE
}


export function applyContractExportFont(worksheet: ExcelJS.Worksheet) {
  const spacerColumns = new Set<number>()
  for (let column = 1; column <= worksheet.columnCount; column += 1) {
    if (isContractExportMatchCodeSpacerColumn(worksheet, column)) spacerColumns.add(column)
  }
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    const size = contractExportFontSizeForRow(row.number)
    if (row.font) row.font = withContractExportFont(row.font, size)
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      if (spacerColumns.has(column)) return
      cell.font = withContractExportFont(cell.font, size)
    })
  })
}


export function applyContractExportThemeFont(workbook: ExcelJS.Workbook) {
  const themes = (workbook.model as unknown as { themes?: Record<string, string> }).themes
  if (!themes) return
  for (const [key, xml] of Object.entries(themes)) {
    if (typeof xml !== 'string') continue
    themes[key] = xml
      .replace(/<a:latin typeface="[^"]*"/g, `<a:latin typeface="${CONTRACT_EXPORT_FONT_NAME}"`)
      .replace(/<a:ea typeface="[^"]*"/g, `<a:ea typeface="${CONTRACT_EXPORT_FONT_NAME}"`)
      .replace(/<a:cs typeface="[^"]*"/g, `<a:cs typeface="${CONTRACT_EXPORT_FONT_NAME}"`)
  }
}


export function sanitizeSheetNamePart(value: string) {
  return value.replace(/[\\/:?*[\]]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').trim()
}


export function contractExportSheetName(supplier: string, material: string, usedNames?: Set<string>) {
  const kind = contractExportSheetKind(material)
  const supplierName = sanitizeSheetNamePart(supplier) || '未命名供应商'
  const suffix = `-${kind}`
  let name = `${supplierName.slice(0, 31 - suffix.length)}${suffix}`
  if (!usedNames) return name
  let serial = 2
  while (usedNames.has(name)) {
    const extra = String(serial)
    name = `${supplierName.slice(0, Math.max(1, 31 - suffix.length - extra.length))}${extra}${suffix}`
    serial += 1
  }
  usedNames.add(name)
  return name
}
