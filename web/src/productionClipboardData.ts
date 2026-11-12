import { parseSelectionTsv } from './dataWorkspaceSelection'
import { productionClipboardDisplayNumber } from './productionClipboardNumber'
import { PRODUCTION_IMAGE_HTML_MAX_CHARACTERS } from '../../shared/production-image-limits'

export type ProductionClipboardData = { cells: string[][]; numbers?: (string | undefined)[][]; numberSources?: ('display' | undefined)[][]; unsupported?: { row: number; column: number; reason: string }[]; images?: { row: number; column: number; files: File[] }[]; imageMode?: 'replace' | 'append' }
export const PRODUCTION_CLIPBOARD_MAX_ROWS = 200
export const PRODUCTION_CLIPBOARD_MAX_CELLS = 10000
const MAX_CHARACTERS = 2_000_000

export function productionClipboardHasMatrix(html: string) {
  return /<table[\s>]/i.test(html) && ((html.match(/<t[dh][\s>]/gi)?.length ?? 0) > 1 || /(?:colspan|rowspan)\s*=\s*["']?(?:[2-9]|\d{2,})/i.test(html))
}

export function validateProductionClipboardSize(cells: string[][]) {
  if (cells.length > PRODUCTION_CLIPBOARD_MAX_ROWS) throw new Error('一次最多粘贴 200 行。')
  if (cells.reduce((count, row) => count + row.length, 0) > PRODUCTION_CLIPBOARD_MAX_CELLS) throw new Error('一次最多粘贴 10000 个单元格。')
}

function validateTsv(text: string) {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const source = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  let rows = 1; let cells = 1; let quoted = false; let start = true; let closed = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"') { if (source[i + 1] === '"') i++; else { quoted = false; closed = true } }
      continue
    }
    if (char === '"' && start) { quoted = true; start = false; continue }
    if (char === '\t' || char === '\n') {
      start = true; closed = false; cells++
      if (char === '\n') rows++
      if (rows > PRODUCTION_CLIPBOARD_MAX_ROWS) throw new Error('一次最多粘贴 200 行。')
      if (cells > PRODUCTION_CLIPBOARD_MAX_CELLS) throw new Error('一次最多粘贴 10000 个单元格。')
    } else {
      if (closed) throw new Error('剪贴板中的引号格式不完整，请重新复制完整区域；未修改任何单元格。')
      start = false
    }
  }
  if (quoted) throw new Error('剪贴板中的双引号未闭合，请重新复制完整区域；未修改任何单元格。')
}

function cellText(cell: Element): string {
  const copy = cell.cloneNode(true) as Element
  copy.querySelectorAll('script,style').forEach((node) => node.remove())
  copy.querySelectorAll('br').forEach((node) => node.replaceWith('\n'))
  copy.querySelectorAll('div,p').forEach((node) => { if (node.nextSibling) node.append('\n') })
  return copy.textContent ?? ''
}

function htmlClipboardData(html: string): ProductionClipboardData | null {
  if (!/<table[\s>]/i.test(html) || typeof DOMParser === 'undefined') return null
  const document = new DOMParser().parseFromString(html, 'text/html')
  const table = document.querySelector('table')
  if (!table) return null
  if (table.querySelector('table')) throw new Error('剪贴板包含嵌套表格，请在 Excel 中复制普通矩形区域。')
  const rows = Array.from(table.rows)
  if (rows.length > PRODUCTION_CLIPBOARD_MAX_ROWS) throw new Error('一次最多粘贴 200 行。')
  const cells: string[][] = []
  const numbers: (string | undefined)[][] = []
  const numberSources: ('display' | undefined)[][] = []
  const sourceStyle = Array.from(document.querySelectorAll('style')).map((node) => node.textContent ?? '').join('\n')
  const classStyles = new Map(Array.from(sourceStyle.matchAll(/\.([\w-]+)\s*\{([^}]+)\}/g), (match) => [match[1]!, match[2]!]))
  const occupied: boolean[][] = []
  const unsupported: NonNullable<ProductionClipboardData['unsupported']> = []
  let width = 0
  rows.forEach((row, y) => {
    let x = 0
    for (const cell of Array.from(row.cells)) {
      while (occupied[y]?.[x]) x++
      const height = cell.rowSpan === 0 ? rows.length - y : Math.max(1, cell.rowSpan)
      const span = Math.max(1, cell.colSpan)
      if (y + height > PRODUCTION_CLIPBOARD_MAX_ROWS || (x + span) * Math.max(rows.length, y + height) > PRODUCTION_CLIPBOARD_MAX_CELLS) throw new Error('剪贴板合并区域过大，一次最多 200 行、10000 个单元格。')
      for (let dy = 0; dy < height; dy++) for (let dx = 0; dx < span; dx++) {
        const ry = y + dy; const cx = x + dx
        if (occupied[ry]?.[cx]) throw new Error('剪贴板中的合并区域重叠，请重新复制矩形区域。')
        const marks = occupied[ry] ??= []; marks[cx] = true
        const values = cells[ry] ??= []; values[cx] = ''
      }
      cells[y]![x] = cellText(cell)
      if (cell.querySelector('img,svg,object,iframe,v\\:imagedata,imagedata')) unsupported.push({ row: y, column: x, reason: '图片或嵌入对象需在附件格单独粘贴/上传，未转换为空值' })
      const numeric = cell.getAttribute('data-aibj-number') ?? cell.getAttribute('x:num')
      if (numeric !== null && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(numeric)) (numbers[y] ??= [])[x] = numeric
      else {
        const classes = Array.from(cell.classList).filter((name) => /^[\w-]+$/.test(name))
        const classStyle = classes.map((name) => classStyles.get(name) ?? '').join(';')
        const display = productionClipboardDisplayNumber(cells[y]![x]!, sourceStyle, classStyle + ';' + (cell.getAttribute('style') ?? ''), cell.hasAttribute('x:str') || cell.getAttribute('data-aibj-type') === 'text')
        if (display !== undefined) { (numbers[y] ??= [])[x] = display; (numberSources[y] ??= [])[x] = 'display' }
      }
      x += span
      width = Math.max(width, x)
    }
  })
  for (let y = 0; y < cells.length; y++) cells[y] = Array.from({ length: width }, (_, x) => cells[y]?.[x] ?? '')
  validateProductionClipboardSize(cells)
  return cells.length && width ? { cells, numbers, numberSources, unsupported } : null
}

export function parseProductionClipboardData(text: string, html = ''): ProductionClipboardData {
  const imageHtml = /<(?:img|v:imagedata|imagedata)[\s>]/i.test(html)
  if (text.length > MAX_CHARACTERS || !imageHtml && text.length + html.length > MAX_CHARACTERS) throw new Error('剪贴板内容过大，请分批复制（文字最多 200 万字符）。')
  if (imageHtml && html.length > PRODUCTION_IMAGE_HTML_MAX_CHARACTERS) throw new Error('剪贴板图片编码及表格内容超过 1536M 字符，请分批复制（原图合计最多 1024MB）。')
  const table = htmlClipboardData(html)
  if (table) {
    // Native Excel HTML indents text after <br>; its quoted TSV retains actual whitespace.
    if (text && /\b(?:Excel\.Sheet|Microsoft Excel|WPS Office)\b/i.test(html)) {
      try {
        validateTsv(text)
        const plain = parseSelectionTsv(text)
        if (plain.length === table.cells.length && plain.every((row, index) => row.length === table.cells[index]!.length)) table.cells = plain
      } catch { /* A valid HTML matrix remains usable when the text representation is incomplete. */ }
    }
    return table
  }
  validateTsv(text)
  const parsed = parseSelectionTsv(text)
  const width = Math.max(1, ...parsed.map((row) => row.length))
  if (parsed.length * width > PRODUCTION_CLIPBOARD_MAX_CELLS) throw new Error('一次最多粘贴 10000 个单元格。')
  const cells = parsed.length ? parsed.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? '')) : [['']]
  validateProductionClipboardSize(cells)
  return { cells }
}
