import { readSheet } from 'read-excel-file/browser'
import { normalizeCadImageHeader } from './cadImageHeader'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { excelDraftImageAt, loadExcelSheetImages } from './quoteImportCore'
import { DEFAULT_SALE_CURRENCY } from '../../shared/currencies'
import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { GRID_MAX_ROWS, creationGridAttachmentColumns, creationGridColumns, newGridRow, pasteGridCells, validateGridAttachments, type GridRow, type ProductionGridHandler } from './productionOrderGridModel'

export const productionGridImportColumns = [
  ...creationGridColumns().map(({ label }) => label),
  ...creationGridAttachmentColumns().filter(({ slot }) => slot !== 'dxfFiles').map(({ label }) => label),
]

function imageFile(url: string, name: string) {
  const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(url)
  if (!match) throw new Error('图片列请嵌入实际图片，不支持图片链接或文件路径。')
  const bytes = Uint8Array.from(atob(match[2]!), (char) => char.charCodeAt(0))
  return new File([bytes], name, { type: match[1] })
}

export async function parseProductionOrderGridBuffer(fileName: string, buffer: ArrayBuffer, role: ProductionCreationRole = 'sales', handlers: readonly ProductionGridHandler[] = []): Promise<GridRow[]> {
  const gridColumns = creationGridColumns(role)
  const gridAttachmentColumns = creationGridAttachmentColumns(role)
  const productionGridImportColumns = [...gridColumns.map(({ label }) => label), ...gridAttachmentColumns.filter(({ slot }) => slot !== 'dxfFiles').map(({ label }) => label)]
  if (!/\.xlsx$/i.test(fileName)) throw new Error('仅支持 .xlsx 文件，请将旧 .xls 文件另存为 .xlsx。')
  if (role !== 'sales' && buffer.byteLength > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
  let images: Awaited<ReturnType<typeof loadExcelSheetImages>>
  let cells: unknown[][]
  try {
    images = await loadExcelSheetImages(buffer, { limitBytes: role !== 'sales' })
    cells = await readSheet(buffer)
  } catch (reason) {
    if (reason instanceof Error && /^Excel .*过大/.test(reason.message)) throw reason
    throw new Error('Excel 文件无法读取，请确认文件未损坏或加密，并另存为 .xlsx 后重试。')
  }
  const headers = (cells[0] ?? []).map((cell) => {
    const label = String(cell ?? '').trim()
    return /^(?:是否)?需(?:要)?确认CAD(?:图)?$/.test(label.replace(/\s/g, '')) ? '需确认CAD图'
      : ['是否需要提供产品影像', '需要提供产品影像', '需提供产品影像', '需产品影像'].includes(label) ? '需产品影像'
      : ['需要确认版种', '是否需要确认版种', '是否需要版种', '需要确认模具', '是否需要确认模具', '是否需要模具'].includes(label) ? '需确认版种'
      : label === '马帮订单' ? '马帮单号'
      : label === '售价' ? '客户售价'
      : label === '售价单位' ? '售价币种'
      : ['备注', '生产单业务备注'].includes(label) ? '业务备注'
      : label === '原表合计（参考）' ? '旧表参考合计'
      : label === '单价' ? '供应商参考价'
      : label === '确认工费' ? '核定工费'
      : ['业务生产要求', '生产要求（业务填写）', '生产要求(业务填写)'].includes(label) ? '生产要求'
      : /^客户\s*logo$/i.test(label) ? 'LOGO图' : normalizeCadImageHeader(label)
  })
  const detectedRole = headers.includes('核定工费') ? 'quoter' : headers.includes('供应商参考价') || headers.includes('供应商备注') ? 'design_dev' : headers.includes('业务SKU') ? 'sales' : null
  if (detectedRole && detectedRole !== role) throw new Error('模板与当前建单身份不一致，请先切换建单身份或下载对应模板。')
  if (!headers.includes('订单类型') && headers.includes('SKU') && headers.includes('序号')) {
    const { parseLegacyProductionRoleRows } = await import('./productionRoleLegacyImport')
    return parseLegacyProductionRoleRows(fileName, buffer, role, cells)
  }
  const productColumns = headers.flatMap((label, column) => {
    if (label === '产品图') return [{ slot: 'productImages' as const, label, column, order: 0 }]
    const match = /^产品图([1-9]\d*)$/.exec(label)
    if (match && Number.isSafeInteger(Number(match[1]))) return [{ slot: 'productImages' as const, label, column, order: Number(match[1]) }]
    if (label.startsWith('产品图')) throw new Error(`${label}列名无效，请使用产品图或产品图1、产品图2等正整数编号。`)
    return []
  }).sort((a, b) => a.order - b.order)
  const missing = productionGridImportColumns.filter((label) => !['跟单员', '需产品影像'].includes(label) && (label === '产品图' ? !productColumns.length : !headers.includes(label)))
  if (missing.length) throw new Error(`模板缺少列：${missing.join('、')}。请下载新版模板。`)
  if (new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length) throw new Error('模板存在重复列名，请检查首行表头。')
  const indexes = productionGridImportColumns.map((label) => headers.indexOf(label))
  type ImageColumn = { slot: (typeof gridAttachmentColumns)[number]['slot']; label: string; column: number }
  const attachmentColumns = gridAttachmentColumns.filter(({ slot }) => slot !== 'dxfFiles').flatMap<ImageColumn>(({ slot, label }) => (
    slot === 'productImages' ? productColumns.map(({ slot, label, column }) => ({ slot, label, column }))
      : [{ slot, label, column: headers.indexOf(label) }]
  ))
  const imageColumns = new Set(attachmentColumns.map(({ column }) => column))
  const offsets = new Set(cells.slice(1).map((_, index) => index + 1))
  for (const key of [...images.embeddedImages.keys(), ...images.dispimgCells.keys()]) {
    const [row, col] = key.split(':').map(Number)
    if (row! > 0 && imageColumns.has(col!)) offsets.add(row!)
  }
  const orders: GridRow[] = []
  const errors: string[] = []
  let populated = 0
  for (const offset of [...offsets].sort((a, b) => a - b)) {
    const values = indexes.map((index) => String(cells[offset]?.[index] ?? '').trim())
    const attachments = await Promise.all(attachmentColumns.map(async ({ slot, label, column }) => {
      return { slot, label, value: String(cells[offset]?.[column] ?? '').trim(), image: await excelDraftImageAt(images, offset, column, String(cells[offset]?.[column] ?? '')) }
    }))
    if (!values.some(Boolean) && !attachments.some(({ image, value }) => image || value)) continue
    if (++populated > GRID_MAX_ROWS) throw new Error(`一次最多导入 ${GRID_MAX_ROWS} 行生产单。`)
    try {
      const textValues = values.slice(0, gridColumns.length)
      const currencyIndex = gridColumns.findIndex(({ key }) => key === 'saleCurrency')
      if (currencyIndex >= 0 && !textValues[currencyIndex]) textValues[currencyIndex] = DEFAULT_SALE_CURRENCY
      const row = pasteGridCells([newGridRow()], 0, 0, [gridColumns.map(({ label }) => label), textValues], role, undefined, handlers)[0]!
      row.attachments = attachments.flatMap(({ slot, label, value, image }) => {
        if (!image && value) throw new Error(`${label}列请嵌入实际图片，不能填写文件名或路径。`)
        return image ? [{ slot, file: imageFile(image.url, image.name || `${label}-${offset + 1}.png`) }] : []
      })
      validateGridAttachments(row.attachments, { unlimitedProductImages: role === 'sales' })
      orders.push(row)
    } catch (reason) { errors.push(`Excel 第 ${offset + 1} 行：${reason instanceof Error ? reason.message : '读取失败，请检查该行内容。'}`) }
  }
  if (errors.length) throw new Error(errors.slice(0, 10).join('\n') + (errors.length > 10 ? `\n另有 ${errors.length - 10} 行有错误。` : ''))
  if (!orders.length) throw new Error('Excel 中没有可导入的生产单，请在表头下填写数据。')
  return orders
}
