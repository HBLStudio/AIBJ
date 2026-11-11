import type JSZip from 'jszip'
import { MAX_EXCEL_IMPORT_BYTES, MAX_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits'
import { readImageDimensions } from '../../shared/image-dimensions'
import { cropExcelImage } from './excelImageCrop'
import { PRODUCTION_CLIPBOARD_MAX_CELLS, PRODUCTION_CLIPBOARD_MAX_ROWS, type ProductionClipboardData } from './productionClipboardData'
import { drawingBounds, excelPoint, excelRegion, excelRelationships, excelXml, imageExcelZip, xmlAttribute, xmlBlocks, xmlText, xmlValue, type ExcelRegion } from './productionImageExcelXml'

export type ProductionImageExcelWorkbook = {
  sheets: string[]
  readRegion: (sheet: string, region: string) => Promise<ProductionClipboardData>
}
type ImageSource = { path?: string; xml: string; reason?: string }
type Group = { row: number; column: number; sources: ImageSource[]; reason?: string }
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }
const intersects = (a: ExcelRegion, b: ExcelRegion) => a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left
const failure = (error: unknown) => error instanceof Error ? error.message : '图片读取失败，请重新选择原文件。'
const dispimg = (value: string) => /(?:_xlfn\.)?DISPIMG\s*\(\s*"((?:[^"]|"")*)"/i.exec(value)?.[1]?.replace(/""/g, '"')
const hidden = (xml: string) => xmlBlocks(xml, 'cNvPr').some(({ attrs }) => /^(?:1|true)$/i.test(xmlAttribute(attrs, 'hidden') ?? ''))
const sourceFor = (xml: string, rels: Map<string, string>): ImageSource => {
  const blip = xmlBlocks(xml, 'blip')[0]
  const path = rels.get(xmlAttribute(blip?.attrs ?? '', 'embed') ?? '')
  return { xml, path, reason: path ? undefined : '未找到图片原文件，或图片只有外部链接' }
}

async function cellImageSources(zip: JSZip) {
  const xml = await excelXml(zip, 'xl/cellimages.xml')
  const rels = await excelRelationships(zip, 'xl/cellimages.xml')
  const result = new Map<string, ImageSource[]>()
  for (const block of xmlBlocks(xml, 'cellImage')) {
    const name = xmlAttribute(xmlBlocks(block.inner, 'cNvPr')[0]?.attrs ?? '', 'name')
    if (!name || hidden(block.inner)) continue
    const sources = xmlBlocks(block.inner, 'pic').map((pic) => sourceFor(pic.xml, rels))
    result.set(name, [...(result.get(name) ?? []), ...sources])
  }
  return result
}

async function sourceFile(zip: JSZip, source: ImageSource, remaining: number, index: number): Promise<File> {
  if (source.reason || !source.path) throw new Error(source.reason ?? '未找到图片原文件')
  const entry = zip.file(source.path)
  if (!entry) throw new Error('原Excel中缺少这张图片文件')
  const extension = source.path.split('.').pop()!.toLowerCase()
  let type = MIME[extension]
  if (!type) throw new Error('图片格式暂不支持，请在原Excel中转换为PNG或JPG')
  const size = Number((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0)
  if (size > remaining) throw new Error('同格图片合计超过16MB，请分批读取')
  let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(await entry.async('uint8array'))
  if (!bytes.length || !readImageDimensions(bytes)) throw new Error('图片内容无效或已损坏')
  const crop = xmlBlocks(source.xml, 'srcRect')[0]
  if (crop && ['l', 'r', 't', 'b'].some((key) => Number(xmlAttribute(crop.attrs, key) ?? 0) !== 0)) {
    if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('当前浏览器不能还原Excel图片裁剪，请先在原Excel中取消裁剪后重试')
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    const normalized = `<a:srcRect ${['l', 't', 'r', 'b'].map((key) => `${key}="${xmlAttribute(crop.attrs, key) ?? 0}"`).join(' ')}/>`
    const data = await cropExcelImage(`data:${type};base64,${btoa(binary)}`, normalized)
    bytes = Uint8Array.from(atob(data.split(',')[1]!), (char) => char.charCodeAt(0))
    type = 'image/png'
  }
  if (bytes.length > remaining) throw new Error('同格图片合计超过16MB，请分批读取')
  return new File([bytes], `原Excel图片-${index + 1}.${type === 'image/png' ? 'png' : extension}`, { type })
}

export async function openProductionImageExcel(fileName: string, buffer: ArrayBuffer): Promise<ProductionImageExcelWorkbook> {
  if (!/\.xlsx$/i.test(fileName)) throw new Error('仅支持 .xlsx 文件，请先在Excel或WPS中另存为 .xlsx。')
  if (buffer.byteLength > MAX_EXCEL_IMPORT_BYTES) throw new Error('Excel 文件不能超过128MB。')
  const zip = await imageExcelZip(buffer)
  const workbook = await excelXml(zip, 'xl/workbook.xml', true)
  const rels = await excelRelationships(zip, 'xl/workbook.xml')
  const sheets = new Map<string, string>()
  for (const block of xmlBlocks(workbook, 'sheet')) {
    const name = xmlAttribute(block.attrs, 'name')
    const path = rels.get(xmlAttribute(block.attrs, 'id') ?? '')
    if (name && path && zip.file(path)) sheets.set(name, path)
  }
  if (!sheets.size) throw new Error('Excel 中没有可读取的工作表。')
  return {
    sheets: [...sheets.keys()],
    async readRegion(sheetName, reference) {
      const path = sheets.get(sheetName)
      if (!path) throw new Error('请明确选择原Excel中的工作表。')
      const region = excelRegion(reference)
      const height = region.bottom - region.top + 1; const width = region.right - region.left + 1
      if (height > PRODUCTION_CLIPBOARD_MAX_ROWS) throw new Error('一次最多读取200行，请缩小区域。')
      if (height * width > PRODUCTION_CLIPBOARD_MAX_CELLS) throw new Error('一次最多读取10000个单元格，请缩小区域。')
      const sheet = await excelXml(zip, path, true)
      const merges = xmlBlocks(sheet, 'mergeCell').map((block) => excelRegion(xmlAttribute(block.attrs, 'ref') ?? ''))
      const data: ProductionClipboardData = { cells: Array.from({ length: height }, () => Array<string>(width).fill('')), images: [], unsupported: [], imageMode: 'replace' }
      const groups = new Map<string, Group>()
      const group = (row: number, column: number) => {
        const key = `${row}:${column}`
        if (!groups.has(key)) groups.set(key, { row, column, sources: [] })
        return groups.get(key)!
      }
      const blockRegion = (bounds: ExcelRegion, reason: string) => {
        for (let row = Math.max(region.top, bounds.top); row <= Math.min(region.bottom, bounds.bottom); row++) {
          for (let column = Math.max(region.left, bounds.left); column <= Math.min(region.right, bounds.right); column++) group(row, column).reason = reason
        }
      }
      const blockMergedImage = (bounds: ExcelRegion) => {
        const overlap = merges.filter((merge) => intersects(merge, bounds) && intersects(merge, region) && (merge.top !== merge.bottom || merge.left !== merge.right))
        for (const merge of overlap) blockRegion(merge, '图片所在的合并区域跨多行或跨多列，请拆分后明确图片归属')
        return overlap.length > 0
      }
      const cellImages = await cellImageSources(zip)
      const strings = xmlBlocks(await excelXml(zip, 'xl/sharedStrings.xml'), 'si').map(({ inner }) => xmlBlocks(inner, 't').map(({ inner }) => xmlText(inner)).join(''))
      for (const cell of xmlBlocks(sheet, 'c')) {
        const at = excelPoint(xmlAttribute(cell.attrs, 'r') ?? '')
        if (!at) continue
        const bounds = { top: at.row, bottom: at.row, left: at.column, right: at.column }
        if (!intersects(region, bounds)) {
          if (/DISPIMG/i.test(cell.inner)) blockMergedImage(bounds)
          continue
        }
        const kind = xmlAttribute(cell.attrs, 't')
        const raw = xmlValue(cell.inner, 'v')
        const value = kind === 's' ? strings[Number(raw)] ?? '' : kind === 'inlineStr' ? xmlBlocks(cell.inner, 't').map(({ inner }) => xmlText(inner)).join('') : raw
        const formula = xmlValue(cell.inner, 'f')
        const id = dispimg(formula) ?? dispimg(value)
        if (id) {
          const sources = cellImages.get(id)
          if (sources?.length) group(at.row, at.column).sources.push(...sources)
          else group(at.row, at.column).reason = '未找到这格DISPIMG所引用的图片'
        } else if (/DISPIMG/i.test(formula + value) || /^(?:file:|https?:).*?\.(?:png|jpe?g|webp|gif|bmp)(?:[?#].*)?$/i.test(value)) {
          group(at.row, at.column).reason = '只有图片公式或链接，无法读取原图片'
        } else if (xmlAttribute(cell.attrs, 'vm')) {
          group(at.row, at.column).reason = '此Excel单元格图片格式暂不支持，请转换为普通插入图片'
        } else data.cells[at.row - region.top]![at.column - region.left] = value
      }
      const sheetRels = await excelRelationships(zip, path)
      for (const drawing of xmlBlocks(sheet, 'drawing')) {
        const drawingPath = sheetRels.get(xmlAttribute(drawing.attrs, 'id') ?? '')
        if (!drawingPath) { blockRegion(region, '绘图关联缺失，无法核对图片位置'); continue }
        let xml: string
        try { xml = await excelXml(zip, drawingPath, true) }
        catch (error) { blockRegion(region, failure(error)); continue }
        const drawingRels = await excelRelationships(zip, drawingPath)
        for (const kind of ['oneCellAnchor', 'twoCellAnchor', 'absoluteAnchor']) for (const anchor of xmlBlocks(xml, kind)) {
          if (hidden(anchor.inner)) continue
          const pictures = xmlBlocks(anchor.inner, 'pic')
          if (!pictures.length) continue
          const bounds = drawingBounds(anchor.inner, kind, sheet)
          if (!bounds.region) { blockRegion(region, '图片没有可核对的单元格位置，无法定位'); continue }
          if (blockMergedImage(bounds.region)) continue
          if (!intersects(region, bounds.region)) continue
          if (bounds.ambiguous || xmlBlocks(anchor.inner, 'grpSp').length) {
            blockRegion(bounds.region, '图片跨多行或跨多列，无法确认单格归属')
          } else group(bounds.region.top, bounds.region.left).sources.push(...pictures.map((pic) => sourceFor(pic.xml, drawingRels)))
        }
      }
      if (xmlBlocks(sheet, 'legacyDrawing').length) blockRegion(region, '工作表含旧式绘图，无法核对所有图片的位置')
      for (const bounds of merges) {
        if (bounds.top === bounds.bottom && bounds.left === bounds.right) continue
        if ([...groups.values()].some((item) => item.row >= bounds.top && item.row <= bounds.bottom && item.column >= bounds.left && item.column <= bounds.right)) blockRegion(bounds, '图片所在的合并区域跨多行或跨多列，请拆分后明确图片归属')
      }
      for (const item of [...groups.values()].sort((a, b) => a.row - b.row || a.column - b.column)) {
        const row = item.row - region.top; const column = item.column - region.left
        let reason = item.reason
        const files: File[] = []
        if (!reason) {
          try {
            let bytes = 0
            for (const source of item.sources) {
              const file = await sourceFile(zip, source, MAX_IMAGE_UPLOAD_BYTES - bytes, files.length)
              files.push(file); bytes += file.size
            }
          } catch (error) { reason = failure(error) }
        }
        if (reason) data.unsupported!.push({ row, column, reason: `${reason}；保留原图，请核对。` })
        else if (files.length) data.images!.push({ row, column, files })
      }
      return data
    },
  }
}
