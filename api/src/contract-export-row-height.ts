import type ExcelJS from 'exceljs'
import { contractExportColumnPixels } from './contract-export-images.js'

const MAX_ROW_HEIGHT = 409.5
const VERTICAL_PADDING = 8

function characterWidth(character: string, fontPixels: number) {
  if (character === '\t') return fontPixels * 2.4
  if (character === ' ') return fontPixels * 0.4
  if (/[MW@%]/u.test(character)) return fontPixels
  return fontPixels * (character.codePointAt(0)! <= 0x7f ? 0.65 : 1.05)
}

// Keep the original characters, including line endings, when a cell needs continuation rows.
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
  const cells: Array<{ column: number; parts: string[]; width: number; fontPixels: number; lineHeight: number }> = []
  row.eachCell((cell, column) => {
    if (typeof cell.value !== 'string' || !cell.value) return
    const size = fontSize ?? cell.font?.size ?? 12
    const fontPixels = size * 4 / 3 * (cell.font?.bold ? 1.05 : 1)
    const width = Math.max(fontPixels, contractExportColumnPixels(worksheet, column) - 12 - (cell.alignment?.indent ?? 0) * fontPixels * 3)
    const lineHeight = Math.ceil(size * 1.5)
    const lines = wrappedLines(cell.value, width, fontPixels)
    const parts: string[] = []
    if (lines.length * lineHeight + VERTICAL_PADDING <= MAX_ROW_HEIGHT) parts.push(cell.value)
    else {
      // Reserve a line for a line break at the end of a continuation segment.
      const perRow = Math.max(1, Math.floor((MAX_ROW_HEIGHT - VERTICAL_PADDING) / lineHeight) - 1)
      for (let offset = 0; offset < lines.length; offset += perRow) parts.push(lines.slice(offset, offset + perRow).join(''))
    }
    cell.alignment = { ...cell.alignment, wrapText: true, shrinkToFit: false }
    cells.push({ column, parts, width, fontPixels, lineHeight })
  })
  const rowCount = Math.max(1, ...cells.map((cell) => cell.parts.length))
  if (rowCount > 1) {
    worksheet.duplicateRow(rowNumber, rowCount - 1, true)
    for (let offset = 1; offset < rowCount; offset += 1) {
      const continuation = worksheet.getRow(rowNumber + offset)
      continuation.eachCell((cell) => { cell.value = null })
    }
  }
  for (let offset = 0; offset < rowCount; offset += 1) {
    const targetRow = worksheet.getRow(rowNumber + offset)
    let height = offset === 0 ? minimumHeight : 15
    for (const cell of cells) {
      const part = cell.parts[offset]
      if (part === undefined) continue
      targetRow.getCell(cell.column).value = part
      height = Math.max(height, wrappedLines(part, cell.width, cell.fontPixels).length * cell.lineHeight + VERTICAL_PADDING)
    }
    targetRow.height = Math.min(MAX_ROW_HEIGHT, height)
  }
  return rowCount
}
