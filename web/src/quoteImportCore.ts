import { readSheet } from 'read-excel-file/browser'
import JSZip from 'jszip'
import { isImageUploadTooSmall } from '../../shared/image-dimensions'
import { MAX_EXCEL_IMPORT_BYTES, MAX_EXCEL_IMPORT_IMAGES, MAX_EXCEL_IMPORT_ROWS, MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { normalizeMaterial, type DraftImage, type ImportedProduct } from './quoteImport'
import { cropExcelImage } from './excelImageCrop'
import { normalizeCadImageHeader } from './cadImageHeader'

function attribute(xml: string, name: string) {
  return new RegExp(`\\b${name}="([^"]+)"`).exec(xml)?.[1]
}

function tagText(xml: string, name: string) {
  return new RegExp(`<(?:(?:\\w+):)?${name}[^>]*>\\s*([^<]+)\\s*</(?:(?:\\w+):)?${name}>`).exec(xml)?.[1]?.trim()
}

function parseCellRef(ref: string | undefined) {
  if (!ref) return null
  const match = /^([A-Z]+)(\d+)$/i.exec(ref.trim())
  if (!match) return null
  const col = [...match[1]!.toUpperCase()].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1
  const row = Number(match[2]) - 1
  if (col < 0 || !Number.isFinite(row) || row < 0) return null
  return { row, col }
}

function dispimgId(value: string) {
  return /DISPIMG\s*\(\s*"([^"]+)"/i.exec(value)?.[1]
}

function relationshipMap(xml: string) {
  const relationships = new Map<string, string>()
  for (const match of xml.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)) {
    const id = attribute(match[1], 'Id')
    const target = attribute(match[1], 'Target')
    if (id && target) relationships.set(id, target.replace(/^\.\.\//, 'xl/'))
  }
  return relationships
}

function mediaPathFromTarget(target: string) {
  const cleaned = target.replace(/\\/g, '/').replace(/^\//, '').replace(/^\.\//, '')
  return cleaned.startsWith('xl/') ? cleaned : `xl/${cleaned}`
}

function isHiddenDrawingPicture(anchor: string) {
  const nvPr = /<(?:\w+:)?cNvPr\b([^>]*)\/?\s*>/.exec(anchor)?.[1]
  const hidden = nvPr ? attribute(nvPr, 'hidden') : undefined
  return hidden === '1' || hidden === 'true'
}

async function mediaToImage(zip: JSZip, mediaPath: string, id: string): Promise<DraftImage | null> {
  const mediaFile = zip.file(mediaPath)
  if (!mediaFile) return null
  const bytes = await mediaFile.async('uint8array')
  if (isImageUploadTooSmall(bytes)) return null
  const extension = mediaPath.split('.').pop()?.toLowerCase() ?? 'png'
  const mime = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'webp' ? 'image/webp' : 'image/png'
  return { id, name: mediaPath.split('/').pop() ?? 'Excel 图片', url: `data:${mime};base64,${await mediaFile.async('base64')}` }
}

async function openExcelZip(buffer: ArrayBuffer, limitBytes = true) {
  const zip = await JSZip.loadAsync(buffer)
  const entries = Object.values(zip.files)
  if (entries.length > MAX_EXCEL_IMPORT_IMAGES * 4) throw new Error('Excel 文件内容过大，请拆分后再导入。')
  const uncompressedBytes = entries.reduce((total, entry) => {
    const size = Number((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0)
    return total + (Number.isFinite(size) ? size : 0)
  }, 0)
  if (limitBytes && uncompressedBytes > MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES) throw new Error('Excel 解压内容过大，请拆分后再导入。')
  return zip
}

async function extractDrawingImages(zip: JSZip) {
  const images = new Map<string, DraftImage>()
  const crops = new Map<string, string>()
  const drawingPath = Object.keys(zip.files).find((name) => /^xl\/drawings\/drawing\d+\.xml$/.test(name))
  if (!drawingPath) return { images, crops }
  const drawingXml = await zip.file(drawingPath)!.async('string')
  const relsFile = zip.file(`xl/drawings/_rels/${drawingPath.split('/').pop()}.rels`)
  if (!relsFile) return { images, crops }
  const relationships = relationshipMap(await relsFile.async('string'))
  const anchors = [...drawingXml.matchAll(/<(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)>/g)]
  await Promise.all(anchors.map(async (match) => {
    const anchor = match[1]
    const from = /<(?:\w+:)?from\b[^>]*>([\s\S]*?)<\/(?:\w+:)?from>/.exec(anchor)?.[1]
    const blip = /<(?:\w+:)?blip\b([^>]*)\/?\s*>/.exec(anchor)?.[1]
    const col = from ? tagText(from, 'col') : undefined
    const row = from ? tagText(from, 'row') : undefined
    const relationId = blip ? attribute(blip, 'embed') : undefined
    const target = relationId ? relationships.get(relationId) : undefined
    if (col == null || row == null || !target || isHiddenDrawingPicture(anchor)) return
    const image = await mediaToImage(zip, mediaPathFromTarget(target), `excel-image-${row}-${col}`)
    const key = `${row}:${col}`
    if (image) {
      images.set(key, image)
      if (/<(?:\w+:)?srcRect\b/.test(anchor)) crops.set(key, anchor)
    }
  }))
  return { images, crops }
}

async function extractCellImages(zip: JSZip) {
  const images = new Map<string, DraftImage>()
  const crops = new Map<string, string>()
  const cellImagesFile = zip.file('xl/cellimages.xml')
  const relsFile = zip.file('xl/_rels/cellimages.xml.rels')
  if (!cellImagesFile || !relsFile) return { images, crops }
  const relationships = relationshipMap(await relsFile.async('string'))
  const xml = await cellImagesFile.async('string')
  const blocks = [...xml.matchAll(/<(?:[\w]+:)?cellImage\b[^>]*>([\s\S]*?)<\/(?:[\w]+:)?cellImage>/g)]
  for (const match of blocks) {
    const block = match[1] ?? ''
    const cNvPr = /<(?:[\w]+:)?cNvPr\b([^>]*)\/?\s*>/.exec(block)?.[1]
    const imageId = cNvPr ? attribute(cNvPr, 'name') : undefined
    const blip = /<(?:[\w]+:)?blip\b([^>]*)\/?\s*>/.exec(block)?.[1]
    const relationId = blip ? attribute(blip, 'embed') : undefined
    const target = relationId ? relationships.get(relationId) : undefined
    if (!imageId || !target) continue
    const image = await mediaToImage(zip, mediaPathFromTarget(target), `excel-cell-${imageId}`)
    if (image) {
      images.set(imageId, image)
      if (/<(?:\w+:)?srcRect\b/.test(block)) crops.set(imageId, block)
    }
  }
  return { images, crops }
}

async function extractDispimgCells(zip: JSZip) {
  const cells = new Map<string, string>()
  const workbook = zip.file('xl/workbook.xml')
  const workbookRels = zip.file('xl/_rels/workbook.xml.rels')
  if (!workbook || !workbookRels) return cells
  const firstSheet = /<sheet\b([^>]*)\/?\s*>/.exec(await workbook.async('string'))?.[1]
  const sheetRid = firstSheet ? attribute(firstSheet, 'id') : undefined
  const relationships = relationshipMap(await workbookRels.async('string'))
  const target = sheetRid ? relationships.get(sheetRid) : undefined
  const sheetFile = (target ? zip.file(mediaPathFromTarget(target)) : null) ?? zip.file('xl/worksheets/sheet1.xml')
  if (!sheetFile) return cells
  const sheetXml = await sheetFile.async('string')
  for (const match of sheetXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
    const addr = parseCellRef(attribute(match[1] ?? '', 'r'))
    const inner = match[2] ?? ''
    const imageId = dispimgId(tagText(inner, 'f') ?? '') ?? dispimgId(tagText(inner, 'v') ?? '')
    if (addr && imageId) cells.set(`${addr.row}:${addr.col}`, imageId)
  }
  return cells
}

export type ExcelSheetImages = {
  embeddedImages: Map<string, DraftImage>
  embeddedImageCrops: Map<string, string>
  cellImages: Map<string, DraftImage>
  cellImageCrops: Map<string, string>
  dispimgCells: Map<string, string>
}

export async function loadExcelSheetImages(buffer: ArrayBuffer, options: { limitBytes?: boolean } = {}): Promise<ExcelSheetImages> {
  const zip = await openExcelZip(buffer, options.limitBytes)
  const [drawings, cells, dispimgCells] = await Promise.all([extractDrawingImages(zip), extractCellImages(zip), extractDispimgCells(zip)])
  return { embeddedImages: drawings.images, embeddedImageCrops: drawings.crops, cellImages: cells.images, cellImageCrops: cells.crops, dispimgCells }
}

export async function excelDraftImageAt(images: ExcelSheetImages, sheetRow0: number, col0: number, cellValue: string): Promise<DraftImage | null> {
  const cellKey = `${sheetRow0}:${col0}`
  const value = cellValue.trim()
  const imageId = images.dispimgCells.get(cellKey) ?? dispimgId(value)
  const cellImage = imageId ? images.cellImages.get(imageId) : undefined
  if (cellImage) {
    const crop = imageId ? images.cellImageCrops.get(imageId) : undefined
    return crop ? { ...cellImage, url: await cropExcelImage(cellImage.url, crop) } : cellImage
  }
  const embeddedImage = images.embeddedImages.get(cellKey)
  if (embeddedImage) {
    const crop = images.embeddedImageCrops.get(cellKey)
    return crop ? { ...embeddedImage, url: await cropExcelImage(embeddedImage.url, crop) } : embeddedImage
  }
  if (value.startsWith('data:image/')) return { id: `excel-${cellKey}`, name: 'Excel 图片', url: value }
  if (/^https?:\/\//i.test(value)) return { id: `excel-${cellKey}`, name: 'Excel 图片', url: value }
  return null
}

export async function parseExcelProductsBuffer(fileName: string, buffer: ArrayBuffer): Promise<{ products: ImportedProduct[]; warnings: string[] }> {
  const extension = fileName.toLowerCase().split('.').pop()
  if (extension !== 'xlsx') throw new Error('仅支持 .xlsx 文件。请先将旧 .xls 文件另存为 .xlsx。')
  if (buffer.byteLength > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
  const rows = await readSheet(buffer)
  if (!rows.length) throw new Error('Excel 中没有可读取的工作表。')
  const sheetName = 'Sheet1'
  const sheetImages = await loadExcelSheetImages(buffer)
  const headers = (rows[0] ?? []).map((value: unknown) => String(value ?? '').trim())
  const descriptionIndex = headers.indexOf('补充描述')
  const productDescriptionIndex = headers.indexOf('产品描述')
  const legacyProductionIndex = headers.indexOf('生产要求')
  const materialIndex = headers.indexOf('材质')
  const styleIndex = headers.indexOf('款式')
  const customerIndex = headers.indexOf('客户名称')
  const skuIndex = headers.indexOf('SKU')
  const supplierNoteIndex = headers.indexOf('供应商备注')
  const imageIndexes = headers.map((header: string, index: number) => header.startsWith('图片') ? index : -1).filter((index: number) => index >= 0)
  const cadIndexes = headers.map((header, index) => /^CAD图\d*$/.test(normalizeCadImageHeader(header)) ? index : -1).filter((index) => index >= 0)
  const productionIndex = descriptionIndex >= 0 ? descriptionIndex : productDescriptionIndex >= 0 ? productDescriptionIndex : legacyProductionIndex
  if (productionIndex < 0 || materialIndex < 0 || styleIndex < 0 || customerIndex < 0 || imageIndexes.length === 0) throw new Error('未找到模板所需列。首行必须包含补充描述、材质、款式、客户名称和至少一列图片。')
  const dataRows = rows.slice(1)
  if (dataRows.filter((row: unknown[]) => row.some((value: unknown) => String(value ?? '').trim())).length > MAX_EXCEL_IMPORT_ROWS) throw new Error(`Excel 最多支持 ${MAX_EXCEL_IMPORT_ROWS} 行产品。`)
  const warnings: string[] = []
  const products: ImportedProduct[] = []
  for (const [rowOffset, row] of dataRows.entries()) {
    const values = row as unknown[]
    if (!values.some((value) => String(value ?? '').trim())) continue
    const rowNumber = rowOffset + 2
    const images: DraftImage[] = []
    const cadImages: DraftImage[] = []
    for (const index of [...imageIndexes, ...cadIndexes]) {
      const value = String(values[index] ?? '').trim()
      const image = await excelDraftImageAt(sheetImages, rowOffset + 1, index, value)
      if (image) (cadIndexes.includes(index) ? cadImages : images).push({ ...image, id: `excel-${rowNumber}-${index}`, name: image.name || `第${rowNumber}行-${headers[index]}` })
      else if (value) warnings.push(`第${rowNumber}行${headers[index]}不是可预览的图片文件或 URL，已保留为待补图片位。`)
    }
    products.push({
      id: `excel-${rowNumber}-${Date.now()}`,
      images,
      cadImages,
      productionRequirement: String(values[productionIndex] ?? '').trim(),
      material: normalizeMaterial(values[materialIndex]),
      style: String(values[styleIndex] ?? '').trim(),
      customer: String(values[customerIndex] ?? '').trim(),
      sku: skuIndex >= 0 ? String(values[skuIndex] ?? '').trim() : '',
      supplierNote: supplierNoteIndex >= 0 ? String(values[supplierNoteIndex] ?? '').trim() : '',
      source: 'excel',
      sourceLabel: `${sheetName} · 第 ${rowNumber} 行`,
    })
  }
  if (!products.length) throw new Error('Excel 中没有可导入的产品行。')
  return { products, warnings }
}
