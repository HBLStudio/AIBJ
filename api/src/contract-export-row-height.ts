import type ExcelJS from 'exceljs'
import { contractExportColumnPixels } from './contract-export-images.js'
import { preserveContractExportRowMerges } from './contract-export-row-merges.js'
import { isContractExportMatchCodeSpacerColumn } from './contract-export-template.js'

const MAX_ROW_HEIGHT = 409.5
const VERTICAL_PADDING = 4
const CJK_FONT_RE = /微软雅黑|宋体|黑体|楷体|仿宋|等线|Microsoft YaHei|SimSun|SimHei|DengXian/i

function characterWidth(character: string, fontPixels: number) {
  if (character === '\t') return fontPixels * 2.4
  if (character === ' ') return fontPixels * 0.34
  if (/[ilIjtfr1.,:;!'|\-\\/()[\]]/u.test(character)) return fontPixels * 0.42
  if (/[MW@%]/u.test(character)) return fontPixels * 0.92
  return fontPixels * (character.codePointAt(0)! <= 0x7f ? 0.6 : 1.01)
}

function textColumnPixels(worksheet: ExcelJS.Worksheet, column: number, cell: ExcelJS.Cell) {
  const width = Number(worksheet.getColumn(column).width)
  const resolved = Number.isFinite(width) ? width : 8.43
  const isCjkTemplate = cell.font?.charset === 134
    || CJK_FONT_RE.test(cell.font?.name ?? '')
    || worksheet.properties.defaultColWidth === 9
  return isCjkTemplate ? Math.max(1, Math.round(resolved * 8)) : contractExportColumnPixels(worksheet, column)
}

function lineHeightForFont(size: number) {
  return Math.ceil((size * 1.3125 + 1.5) * 4) / 4
}

// Estimate wrapping without changing the original cell text.
function wrappedLines(text: string, width: number, fontPixels: number) {
  const lines = ['']
  let used = 0
  const tokens = text.match(/\r\n|\r|\n|[A-Za-z0-9_./@+-]+|[ \t]+|./gu) ?? []
  const append = (text: string, pixels: number) => {
    if (used > 0 && used + pixels > width) {
      lines.push('')
      used = 0
    }
    lines[lines.length - 1] += text
    used += pixels
  }
  for (const token of tokens) {
    if (/^[\r\n]+$/u.test(token)) {
      lines[lines.length - 1] += token
      lines.push('')
      used = 0
      continue
    }
    const pixels = [...token].reduce((sum, character) => sum + characterWidth(character, fontPixels), 0)
    if (pixels <= width) append(token, pixels)
    else for (const character of token) append(character, characterWidth(character, fontPixels))
  }
  return lines
}

/** Fit text before anchoring images. Return the physical row count for this one item. */
export function fitContractExportDataRow(worksheet: ExcelJS.Worksheet, rowNumber: number, fontSize?: number) {
  const row = worksheet.getRow(rowNumber)
  const minimumHeight = Math.min(MAX_ROW_HEIGHT, row.height ?? worksheet.properties.defaultRowHeight ?? 15)
  let requiredHeight = minimumHeight
  row.eachCell((cell, column) => {
    if (worksheet.getColumn(column).hidden) return
    if (typeof cell.value !== 'string' || !cell.value) return
    const size = fontSize ?? cell.font?.size ?? 12
    const fontPixels = size * 4 / 3 * (cell.font?.bold ? 1.05 : 1)
    const width = Math.max(fontPixels, textColumnPixels(worksheet, column, cell) - 10 - (cell.alignment?.indent ?? 0) * fontPixels * 3)
    const lineHeight = lineHeightForFont(size)
    const lines = wrappedLines(cell.value, width, fontPixels)
    requiredHeight = Math.max(requiredHeight, lines.length * lineHeight + VERTICAL_PADDING)
    cell.alignment = { ...cell.alignment, wrapText: true, shrinkToFit: false }
  })
  const rowCount = Math.max(1, Math.ceil(requiredHeight / MAX_ROW_HEIGHT))
  const columnCount = worksheet.columnCount
  if (rowCount > 1) {
    preserveContractExportRowMerges(worksheet, rowNumber + 1, rowCount - 1, () => {
      worksheet.duplicateRow(rowNumber, rowCount - 1, true)
    })
    for (let offset = 1; offset < rowCount; offset += 1) {
      const continuation = worksheet.getRow(rowNumber + offset)
      continuation.eachCell((cell) => { cell.value = null })
    }
    // Each item remains one logical cell per column. Only the top-left cell
    // stores a value, so Excel totals do not count the extra physical rows.
    for (let column = 1; column <= columnCount; column += 1) {
      if (isContractExportMatchCodeSpacerColumn(worksheet, column)) continue
      worksheet.mergeCells(rowNumber, column, rowNumber + rowCount - 1, column)
    }
  }
  for (let offset = 0; offset < rowCount; offset += 1) {
    const targetRow = worksheet.getRow(rowNumber + offset)
    targetRow.height = Math.min(MAX_ROW_HEIGHT, requiredHeight - offset * MAX_ROW_HEIGHT)
  }
  return rowCount
}
