import { PRODUCTION_CLIPBOARD_MAX_CELLS, PRODUCTION_CLIPBOARD_MAX_ROWS, validateProductionClipboardSize } from './productionClipboardData'
import { isWpsOriginalReference } from './productionWpsOriginalImages'
import { PRODUCTION_IMAGE_MAX_BYTES, PRODUCTION_IMAGE_HTML_MAX_CHARACTERS } from '../../shared/production-image-limits'

type Position = { row: number; column: number }
type ImageCell = Position & { files: File[] }
type Issue = Position & { reason: string }
type ImageGroup = { sources: string[] }
type SourceCell = Position & { height: number; width: number; groups: ImageGroup[]; unsupported?: string }
export type ProductionImageClipboardResult = { images: ImageCell[]; issues: Issue[]; notice?: string }
const MAX_BYTES = PRODUCTION_IMAGE_MAX_BYTES
const MAX_HTML = PRODUCTION_IMAGE_HTML_MAX_CHARACTERS
const IMAGE_NODES = 'img,v\\:imagedata,imagedata'
const OBJECT_NODES = 'svg,object,iframe,embed,canvas,video'
const MARKERS = `${IMAGE_NODES},${OBJECT_NODES},v\\:shape,v\\:rect`
const imageType = (type: string) => /^image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml|tiff|x-icon|vnd\.microsoft\.icon)$/i.test(type)
function fail(message: string): never { throw new Error(message) }
const capacity = () => fail('本次粘贴图片总大小超过 1024MB，请分批复制')
const sourceOf = (node: Element) => (node.getAttribute('src') || node.getAttribute('o:href') || node.getAttribute('href') || '').trim()

/** A file list is an unordered snapshot. Only a unique explicit filename establishes an association. */
export function productionClipboardReferencedFile(source: string, files: File[]): File | undefined {
  const value = source.trim()
  if (!value || /^(?:https?:|blob:|data:|javascript:|\/)/i.test(value) || /^[a-z][\w+.-]*:/i.test(value) && !/^(?:file:|cid:|[a-z]:[\\/])/i.test(value)) return undefined
  try {
    const decoded = decodeURIComponent(value.replace(/^cid:/i, '').replace(/^file:/i, ''))
    const basename = decoded.replace(/\\/g, '/').split('/').pop()!
    const name = (/^cid:/i.test(value) ? basename.replace(/@.*$/, '') : basename).toLowerCase()
    if (!/\.[a-z\d]+$/i.test(name)) return undefined
    const matches = files.filter((file) => file.name.toLowerCase() === name)
    return matches.length === 1 ? matches[0] : undefined
  } catch { return undefined }
}

/** Fetch only known authenticated media endpoints; never let clipboard HTML select an arbitrary API. */
export function productionClipboardFetchUrl(source: string, origin: string): string | undefined {
  try {
    for (const character of source) if (character === '\\' || character.charCodeAt(0) < 32) return undefined
    const base = new URL(origin)
    if (!/^https?:$/.test(base.protocol)) return undefined
    const url = new URL(source, base.origin)
    if (url.origin !== base.origin || url.username || url.password) return undefined
    if (url.protocol === 'blob:') return url.href
    if (!/^https?:$/.test(url.protocol)) return undefined
    if (/%(?:2f|5c|2e|00)/i.test(url.pathname)) return undefined
    const media = /^\/api\/(?:production-workspace\/[^/]+\/images\/[^/]+|quotes\/[^/]+\/images\/[^/]+|labor-fee-confirmations\/[^/]+\/images\/[^/]+|reference-records\/[^/]+\/[^/]+\/images\/[^/]+|production-workspace\/[^/]+\/history\/[^/]+\/attachments\/[^/]+\/(?:before|after)\/\d+)$/
    return media.test(url.pathname) ? url.href : undefined
  } catch { return undefined }
}

function validateFile(file: File, remaining: number) {
  if (!imageType(file.type)) fail('文件不是支持的图片格式，请选择图片文件')
  if (file.size === 0) fail('图片文件为空，请重新复制或上传')
  if (file.size > remaining) capacity()
  return file
}

export function productionClipboardInlineFile(source: string, remaining = MAX_BYTES, index = 0): File {
  const match = /^data:(image\/[\w.+-]+)((?:;[^,]*)?),([\s\S]*)$/i.exec(source)
  if (!match || !imageType(match[1]!) || !match[3]) return fail('内嵌图片内容为空、格式不支持或编码无效，请重新复制')
  let bytes: Uint8Array<ArrayBuffer>
  try {
    if (match[2]!.split(';').some((part) => part.toLowerCase() === 'base64')) {
      const encoded = match[3].replace(/\s/g, '')
      if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1 || encoded.includes('=') && encoded.length % 4 !== 0) fail('编码无效')
      if (Math.floor(encoded.length * 3 / 4) - (encoded.match(/=*$/)?.[0].length ?? 0) > remaining) capacity()
      const binary = atob(encoded)
      bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    } else {
      if (/%(?![\da-f]{2})/i.test(match[3])) fail('编码无效')
      const payload = match[3]
      bytes = new Uint8Array(Math.min(payload.length * 3, remaining + 1))
      let offset = 0
      const write = (value: number) => { if (offset >= remaining) capacity(); bytes[offset++] = value }
      for (let i = 0; i < payload.length; i++) {
        if (payload[i] === '%') { write(parseInt(payload.slice(i + 1, i + 3), 16)); i += 2 }
        else {
          const point = payload.codePointAt(i)!
          if (point < 128) write(point)
          else { for (const value of new TextEncoder().encode(String.fromCodePoint(point))) write(value); if (point > 0xffff) i++ }
        }
      }
      bytes = bytes.slice(0, offset)
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('1024MB')) throw error
    return fail('内嵌图片编码无效，请重新复制')
  }
  const extension = match[1]!.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')
  return validateFile(new File([bytes], `粘贴图片-${index + 1}.${extension}`, { type: match[1]!.toLowerCase() }), remaining)
}

async function fetchFile(url: string, remaining: number, index: number, timeout: number): Promise<File> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const read = async () => {
    const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer' })
    if (response.status === 401) fail('登录已失效，请重新登录后粘贴图片')
    if (response.status === 403) fail('没有读取这张图片的权限，请核对图片访问权限')
    if (response.status === 404) fail('原图片已删除或不存在，请重新选择图片')
    if (!response.ok) fail('图片服务暂时不可用，请稍后重试')
    const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (!imageType(type)) fail('图片地址返回的不是支持的图片，请重新复制')
    const size = Number(response.headers.get('content-length'))
    if (size > remaining) capacity()
    if (!response.body) fail('图片内容为空，请重新复制')
    reader = response.body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let bytes = 0
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > remaining) capacity()
      chunks.push(new Uint8Array(part.value))
    }
    return validateFile(new File(chunks, `粘贴图片-${index + 1}.${type.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')}`, { type }), remaining)
  }
  try {
    return await Promise.race([read(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('图片读取超时，请稍后重试')) }, Math.max(1, timeout))
    })])
  } catch (error) {
    if (error instanceof Error && !(error instanceof TypeError) && error.name !== 'AbortError') throw error
    return fail(controller.signal.aborted ? '图片读取超时，请稍后重试' : '图片读取失败，可能已失效或发生跳转，请重新复制或上传')
  } finally {
    clearTimeout(timer)
    controller.abort()
    if (reader) void reader.cancel().catch(() => {})
  }
}

function imageGroups(cell: Element): ImageGroup[] {
  const nodes = Array.from(cell.querySelectorAll(IMAGE_NODES))
  if (nodes.length > 20) return Array.from({ length: 11 }, () => ({ sources: [] }))
  const normal = nodes.filter((node) => node.tagName.toLowerCase() === 'img')
  const pairs = new Map<Element, Element>()
  for (const node of nodes.filter((node) => node.tagName.toLowerCase() !== 'img')) {
    const shapeId = node.closest('v\\:shape,v\\:rect')?.getAttribute('id')
    const mirror = normal.find((image) => !pairs.has(image) && (
      shapeId && (image.getAttribute('v:shapes') ?? '').split(/\s+/).includes(shapeId) ||
      sourceOf(node) && sourceOf(node) === sourceOf(image)
    ))
    if (mirror) { pairs.set(mirror, node); pairs.set(node, mirror) }
  }
  const used = new Set<Element>()
  return nodes.flatMap((node) => {
    if (used.has(node)) return []
    used.add(node)
    const mirror = pairs.get(node)
    if (mirror) used.add(mirror)
    const sources = [...new Set([sourceOf(node), ...(mirror ? [sourceOf(mirror)] : [])])].filter(Boolean)
    // Prefer embedded fallback bytes over an Office local path, but only within a proven mirror pair.
    sources.sort((a, b) => Number(/^data:/i.test(b)) - Number(/^data:/i.test(a)))
    return [{ sources }]
  })
}

function sourceCells(html: string, cells: string[][]): SourceCell[] {
  if (typeof DOMParser === 'undefined') return fail('当前浏览器无法解析图片位置，请在支持的浏览器中重新复制')
  const expanded = html.replace(/<!--\[if[^\]]*\]>([\s\S]*?)<!\[endif\]-->/gi, '$1')
  const document = new DOMParser().parseFromString(expanded, 'text/html')
  const table = document.querySelector('table')
  const result: SourceCell[] = []
  const describe = (cell: Element, row: number, column: number, height: number, width: number) => {
    const multipleShapes = Array.from(cell.querySelectorAll('img')).some((image) => (image.getAttribute('v:shapes') ?? '').trim().split(/\s+/).filter(Boolean).length > 1)
    const unreadable = Boolean(cell.querySelector(OBJECT_NODES)) || Array.from(cell.querySelectorAll('v\\:shape,v\\:rect')).some((shape) => !shape.querySelector(IMAGE_NODES))
    const unsupported = multipleShapes ? '同一备用图片对应多个嵌入图形，无法明确分配，请拆分后重新复制' : unreadable ? '该单元格含无法读取的嵌入对象，请改为图片后重新复制或上传' : undefined
    const groups = imageGroups(cell)
    if (groups.length || unsupported) result.push({ row, column, height, width, groups, unsupported })
  }
  if (!table) {
    if (document.querySelector(MARKERS)) {
      if (cells.length !== 1 || cells[0]?.length !== 1) fail('图片没有表格位置，无法确定对应的单元格，请复制完整图片区域')
      describe(document.body, 0, 0, 1, 1)
    }
    return result
  }
  if (document.querySelectorAll('table').length !== 1) fail('剪贴板包含嵌套或多个表格，无法确定图片位置，请复制普通矩形区域')
  if (Array.from(document.querySelectorAll(MARKERS)).some((node) => !table.contains(node))) fail('表格之外还有图片或嵌入对象，无法确定对应的单元格')
  const rows = Array.from(table.rows)
  if (rows.length > PRODUCTION_CLIPBOARD_MAX_ROWS) fail('一次最多粘贴 200 行')
  const occupied: boolean[][] = []
  let width = 0
  rows.forEach((row, y) => {
    let x = 0
    for (const cell of Array.from(row.cells)) {
      while (occupied[y]?.[x]) x++
      const height = cell.rowSpan === 0 ? rows.length - y : Math.max(1, cell.rowSpan)
      const span = Math.max(1, cell.colSpan)
      if (y + height > PRODUCTION_CLIPBOARD_MAX_ROWS || (x + span) * Math.max(rows.length, y + height) > PRODUCTION_CLIPBOARD_MAX_CELLS) fail('剪贴板合并区域过大，一次最多 200 行、10000 个单元格')
      for (let dy = 0; dy < height; dy++) for (let dx = 0; dx < span; dx++) {
        const marks = occupied[y + dy] ??= []
        if (marks[x + dx]) fail('剪贴板合并区域重叠，请重新复制矩形区域')
        marks[x + dx] = true
      }
      describe(cell, y, x, height, span)
      x += span
      width = Math.max(width, x)
    }
  })
  if (Math.max(rows.length, occupied.length) !== cells.length || cells.some((row) => row.length !== width)) fail('图片位置与来源表格的行列不一致，请重新复制完整区域')
  return result
}

/**
 * Resolve a synchronously captured clipboard snapshot, never a live DataTransfer.
 * Positions are zero based and match parseProductionClipboardData's occupied merge grid.
 * An issue makes that entire source cell ineligible for replacement, even if other pictures read.
 */
export async function resolveProductionImageClipboard(data: { text: string; html: string; files: File[]; attachmentColumns?: readonly number[]; resolveWpsOriginals?: (sources: string[]) => Promise<File[]> }, cells: string[][]): Promise<ProductionImageClipboardResult> {
  const files = [...data.files]
  const grid = cells.map((row) => [...row])
  const html = data.html
  const result: ProductionImageClipboardResult = { images: [], issues: [] }
  const issue = (row: number, column: number, message: string) => result.issues.push({ row, column, reason: `${message}；保留原图。` })
  const rejectAll = (message: string) => {
    grid.forEach((row, y) => row.forEach((_, x) => issue(y, x, message)))
    if (!result.issues.length) issue(0, 0, message)
    return result
  }
  let sources: SourceCell[] = []
  try {
    validateProductionClipboardSize(grid)
    if (html.length > MAX_HTML) fail('剪贴板图片编码及表格内容超过 1536M 字符，请分批复制（原图合计最多 1024MB）')
    if (html) sources = sourceCells(html, grid)
  } catch (error) { return rejectAll(error instanceof Error ? error.message : '无法解析剪贴板图片位置，请重新复制') }
  if (!sources.length) {
    // Excel/WPS may expose a bitmap preview together with the text matrix.
    // The matrix is the authoritative payload when no image node identifies
    // an attachment cell; do not report that preview as an image failure for
    // every text cell.
    const hasTextValue = data.text.replace(/[\t\r\n]/g, '').trim().length > 0
    if (!files.length || hasTextValue || /<table[\s>]/i.test(html)) return result
    if (grid.length !== 1 || grid[0]?.length !== 1) return rejectAll('浏览器只提供了独立图片，无法确定对应的单元格，请单独复制图片后粘贴')
    try {
      if (files.length > 10) fail('同一单元格最多粘贴 10 张图片')
      let remaining = MAX_BYTES
      for (const file of files) { validateFile(file, remaining); remaining -= file.size }
      result.images.push({ row: 0, column: 0, files })
    } catch (error) { issue(0, 0, error instanceof Error ? error.message : '图片读取失败') }
    return result
  }
  // Ignore WPS previews beside text only when the destination is a text
  // column. Attachment cells may carry filenames or captions beside the
  // image reference and still need their original image bytes.
  sources = sources.filter((cell) => {
    const text = grid[cell.row]?.[cell.column]?.trim()
    const wpsOnly = cell.groups.length > 0 && cell.groups.every((group) => group.sources.length > 0 && group.sources.every(isWpsOriginalReference))
    return !(text && wpsOnly && !data.attachmentColumns?.includes(cell.column))
  })
  if (sources.reduce((sum, cell) => sum + cell.groups.length, 0) > 1000) return rejectAll('一次最多提取 1000 张图片，请分批复制')
  let remaining = MAX_BYTES
  let index = 0
  let originals: Promise<File[]> | undefined
  const missingWpsSources = [...new Set(sources.flatMap(cell => cell.groups.flatMap(group => group.sources)).filter(source => isWpsOriginalReference(source) && !productionClipboardReferencedFile(source, files)))]
  const deadline = Date.now() + 15_000
  for (const cell of sources) {
    if (cell.height > 1 || cell.width > 1) {
      const message = cell.height > 1 ? '图片所在合并区域跨越多行，无法确定属于哪条生产单，请拆分后重新复制' : '图片所在合并区域跨越多列，无法确定属于哪个图片字段，请拆分后重新复制'
      for (let y = cell.row; y < cell.row + cell.height; y++) for (let x = cell.column; x < cell.column + cell.width; x++) issue(y, x, message)
      continue
    }
    const resolved: File[] = []
    try {
      if (cell.unsupported) fail(cell.unsupported)
      if (cell.groups.length > 10) fail('同一单元格最多粘贴 10 张图片')
      for (const group of cell.groups) {
        if (!group.sources.length) fail('图片没有有效来源，浏览器未提供图片内容，请重新复制或上传')
        let resolvedFile: File | undefined
        let lastError: unknown
        for (const source of group.sources) {
          try {
            if (/^data:/i.test(source)) resolvedFile = productionClipboardInlineFile(source, remaining, index)
            else {
              const url = productionClipboardFetchUrl(source, typeof location === 'undefined' ? '' : location.origin)
              if (url) {
                if (Date.now() >= deadline) fail('图片读取超时，请分批复制后重试')
                resolvedFile = await fetchFile(url, remaining, index, Math.min(8_000, deadline - Date.now()))
              } else {
                let local = productionClipboardReferencedFile(source, files)
                if (!local && isWpsOriginalReference(source)) {
                  if (!data.resolveWpsOriginals) fail('请先点击「启用WPS原图」，授权图片助手后重新复制并粘贴')
                  originals ??= data.resolveWpsOriginals(missingWpsSources)
                  local = productionClipboardReferencedFile(source, await originals)
                }
                if (!local) fail(/^(?:https?:|blob:|\/)/i.test(source) ? '图片地址不在本站允许读取的图片范围，请上传原图' : '剪贴板未提供可明确对应的逐格图片，请单独复制图片后粘贴')
                resolvedFile = validateFile(local, remaining)
              }
            }
            break
          } catch (error) { lastError = error }
        }
        if (!resolvedFile) throw lastError
        remaining -= resolvedFile.size
        index++
        resolved.push(resolvedFile)
      }
      if (resolved.length) result.images.push({ row: cell.row, column: cell.column, files: resolved })
    } catch (error) { issue(cell.row, cell.column, error instanceof Error ? error.message : '图片读取失败，请重新复制或上传') }
  }
  return result
}
