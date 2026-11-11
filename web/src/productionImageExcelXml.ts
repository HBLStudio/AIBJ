import JSZip from 'jszip'
import { MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES } from '../../shared/upload-limits'

// Match local XML names, as in quoteImportCore, but retain every picture and relation.
export function xmlBlocks(xml: string, name: string) {
  return [...xml.matchAll(new RegExp(`<(?:(?:[\\w.-]+):)?${name}\\b([^>]*?)(?:\\/\\s*>|>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${name}\\s*>)`, 'g'))]
    .map((match) => ({ attrs: match[1]!, inner: match[2] ?? '', xml: match[0] }))
}

export function xmlText(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
    if (code.startsWith('#')) {
      const number = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[code.toLowerCase()] ?? entity
  })
}

export function xmlAttribute(attrs: string, name: string) {
  const value = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs)
  return value ? xmlText(value[1] ?? value[2] ?? '') : undefined
}

export function xmlValue(xml: string, name: string) {
  return xmlText(xmlBlocks(xml, name)[0]?.inner ?? '')
}

export type ExcelPoint = { row: number; column: number }
export type ExcelRegion = { top: number; left: number; bottom: number; right: number }

export function excelPoint(ref: string): ExcelPoint | null {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(ref)
  if (!match) return null
  const column = [...match[1]!.toUpperCase()].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1
  const row = Number(match[2]) - 1
  return column < 16384 && row < 1048576 ? { row, column } : null
}

export function excelRegion(ref: string): ExcelRegion {
  const parts = ref.trim().split(':')
  const start = excelPoint(parts[0] ?? '')
  const end = excelPoint(parts[1] ?? parts[0] ?? '')
  if (parts.length > 2 || !start || !end || end.row < start.row || end.column < start.column) throw new Error('区域格式无效，请填写 Excel 区域，例如 A1:B4。')
  return { top: start.row, left: start.column, bottom: end.row, right: end.column }
}

export function relativeExcelPath(owner: string, target: string) {
  if (/^[a-z][\w+.-]*:/i.test(target) || target.startsWith('//') || /[\\?#]/.test(target) || target.includes(String.fromCharCode(0))) return undefined
  const parts = target.startsWith('/') ? [] : owner.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (!parts.length) return undefined; parts.pop() }
    else parts.push(part)
  }
  return parts.join('/')
}

export async function excelXml(zip: JSZip, path: string, required = false) {
  const file = zip.file(path)
  if (!file) {
    if (required) throw new Error('Excel 文件缺少工作表或关联资料，请重新另存为 .xlsx 后读取。')
    return ''
  }
  const content = await file.async('string')
  if (/<!DOCTYPE|<!ENTITY/i.test(content)) throw new Error('Excel 文件包含不支持的 XML 声明，请重新另存为 .xlsx。')
  return content
}

export async function excelRelationships(zip: JSZip, owner: string) {
  const segments = owner.split('/')
  const name = segments.pop()
  const xml = await excelXml(zip, `${segments.join('/')}/_rels/${name}.rels`)
  const result = new Map<string, string>()
  for (const { attrs } of xmlBlocks(xml, 'Relationship')) {
    const id = xmlAttribute(attrs, 'Id')
    const target = xmlAttribute(attrs, 'Target')
    const resolved = target && xmlAttribute(attrs, 'TargetMode') !== 'External' ? relativeExcelPath(owner, target) : undefined
    if (id && resolved) result.set(id, resolved)
  }
  return result
}

export async function imageExcelZip(buffer: ArrayBuffer) {
  let zip: JSZip
  try { zip = await JSZip.loadAsync(buffer) }
  catch { throw new Error('Excel 文件无法读取，请确认是未加密且完整的 .xlsx 文件。') }
  const entries = Object.values(zip.files)
  const size = entries.reduce((sum, file) => sum + Number((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0)
  if (entries.length > 20000 || !Number.isFinite(size) || size > MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES) throw new Error('Excel 解压内容过大，请拆分文件后读取。')
  return zip
}

function coordinate(xml: string, tag: string) {
  const block = xmlBlocks(xml, tag)[0]
  if (!block) return null
  const get = (name: string) => {
    const value = xmlValue(block.inner, name)
    return /^\d+$/.test(value) ? Number(value) : NaN
  }
  const point = { row: get('row'), column: get('col'), rowOffset: get('rowOff'), columnOffset: get('colOff') }
  return Object.values(point).every(Number.isSafeInteger) && point.row < 1048576 && point.column < 16384 ? point : null
}

function cellSize(sheet: string, row: number, column: number) {
  const defaults = xmlBlocks(sheet, 'sheetFormatPr')[0]?.attrs ?? ''
  let height = Number(xmlAttribute(defaults, 'defaultRowHeight') ?? 15)
  let width = Number(xmlAttribute(defaults, 'defaultColWidth') ?? 8.43)
  const col = xmlBlocks(sheet, 'col').find(({ attrs }) => Number(xmlAttribute(attrs, 'min')) <= column + 1 && Number(xmlAttribute(attrs, 'max')) >= column + 1)
  if (col) width = xmlAttribute(col.attrs, 'hidden') === '1' ? 0 : Number(xmlAttribute(col.attrs, 'width') ?? width)
  const rowBlock = xmlBlocks(sheet, 'row').find(({ attrs }) => Number(xmlAttribute(attrs, 'r')) === row + 1)
  if (rowBlock) height = xmlAttribute(rowBlock.attrs, 'hidden') === '1' ? 0 : Number(xmlAttribute(rowBlock.attrs, 'ht') ?? height)
  return { width: (width < 1 ? Math.floor(width * 12 + 0.5) : Math.floor(width * 7 + 0.5) + 5) * 9525, height: height * 12700 }
}

export function drawingBounds(xml: string, kind: string, sheet: string): { region: ExcelRegion | null; ambiguous: boolean } {
  const start = coordinate(xml, 'from')
  if (!start) return { region: null, ambiguous: true }
  let bottom = start.row; let right = start.column
  if (kind === 'twoCellAnchor') {
    const end = coordinate(xml, 'to')
    if (!end || end.row < start.row || end.column < start.column) return { region: null, ambiguous: true }
    bottom = end.row - (end.rowOffset === 0 && end.row > start.row ? 1 : 0)
    right = end.column - (end.columnOffset === 0 && end.column > start.column ? 1 : 0)
  } else {
    const ext = xmlBlocks(xml, 'ext')[0]?.attrs ?? ''
    const cx = Number(xmlAttribute(ext, 'cx')); const cy = Number(xmlAttribute(ext, 'cy'))
    if (!(cx > 0 && cy > 0)) return { region: null, ambiguous: true }
    // Normal single-cell anchors fit a measured cell. When they overflow, determine
    // the exact affected cells; no file-count, order, or nearest-cell heuristics.
    let remainingX = start.columnOffset + cx
    let remainingY = start.rowOffset + cy
    while (right < 16384 && remainingX > cellSize(sheet, start.row, right).width) {
      remainingX -= cellSize(sheet, start.row, right).width; right++
    }
    while (bottom < 1048576 && remainingY > cellSize(sheet, bottom, start.column).height) {
      remainingY -= cellSize(sheet, bottom, start.column).height; bottom++
      if (bottom - start.row > 200) return { region: null, ambiguous: true }
    }
  }
  return { region: { top: start.row, left: start.column, bottom, right }, ambiguous: bottom !== start.row || right !== start.column }
}
