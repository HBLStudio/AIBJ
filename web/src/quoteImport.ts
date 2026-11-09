import { BULK_QUOTE_CREATE_WARN_COUNT, EXCEL_IMPORT_PARSE_TIMEOUT_MS, MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
export { MATERIAL_OPTIONS, STYLE_OPTIONS, normalizeMaterial } from '../../shared/quote-product-options'

export const QUOTE_IMPORT_TEMPLATE_FILE_NAME = '业务导入模板20260818.xlsx'
export const QUOTE_IMPORT_TEMPLATE_PATH = '/业务导入模板20260818.xlsx?v=20261109'

export function bulkQuoteCreateConfirmMessage(count: number) {
  if (count < BULK_QUOTE_CREATE_WARN_COUNT) return null
  return `一次提交 ${count} 条报价会排队写入飞书并等待识别回写。数量较多时列表可能长时间显示「识别中」，满 5 分钟会标「超时」。确认后继续，或先拆成更小批次。`
}

export type DraftImage = { id: string; name: string; url: string; file?: File }

export type ImportedProduct = {
  id: string
  images: DraftImage[]
  cadImages?: DraftImage[]
  productionRequirement: string
  material: string
  style: string
  customer: string
  sku: string
  supplierNote?: string
  source: 'image' | 'excel'
  sourceLabel?: string
}

export function releaseDraftImage(image: DraftImage) {
  if (image.file && image.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
}

export function releaseProductImages(products: ImportedProduct[]) {
  products.forEach((product) => {
    product.images.forEach(releaseDraftImage)
    product.cadImages?.forEach(releaseDraftImage)
  })
}

export function limitDraftImages(files: File[], max: number) {
  const limited = files.slice(0, Math.max(0, max))
  return { files: limited, truncated: limited.length < files.length }
}

function createImage(file: File, index: number): DraftImage {
  return { id: `${Date.now()}-${index}-${file.name}`, name: file.name, url: URL.createObjectURL(file), file }
}

export function productsFromFiles(files: File[], grouping: 'single' | 'grouped'): ImportedProduct[] {
  if (!files.length) return []
  const makeProduct = (images: DraftImage[], index: number): ImportedProduct => ({
    id: `product-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    images,
    cadImages: [],
    productionRequirement: '',
    material: '',
    style: '',
    customer: '',
    sku: '',
    source: 'image',
  })
  if (grouping === 'grouped') return [makeProduct(files.map(createImage), 0)]
  return files.map((file, index) => makeProduct([createImage(file, index)], index))
}

export function parseExcelProducts(file: File): Promise<{ products: ImportedProduct[]; warnings: string[] }> {
  if (file.size > MAX_EXCEL_IMPORT_BYTES) return Promise.reject(new Error(excelImportFileTooLargeMessage()))
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./quoteImport.worker.ts', import.meta.url), { type: 'module' })
    } catch (error) {
      reject(new Error(`Excel 解析器无法启动：${error instanceof Error ? error.message : '请刷新页面后重试。'}`))
      return
    }
    const timeout = window.setTimeout(() => { worker.terminate(); reject(new Error('Excel 解析超时，请拆分文件后重试。')) }, EXCEL_IMPORT_PARSE_TIMEOUT_MS)
    worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: { products: ImportedProduct[]; warnings: string[] }; error?: string }>) => {
      window.clearTimeout(timeout)
      worker.terminate()
      if (event.data.ok && event.data.result) resolve(event.data.result)
      else reject(new Error(event.data.error || 'Excel 导入失败，请检查模板。'))
    }
    worker.onerror = (event) => {
      window.clearTimeout(timeout)
      worker.terminate()
      const detail = event.message?.trim()
      reject(new Error(detail ? `Excel 解析器运行失败：${detail}` : 'Excel 解析器运行失败，请刷新页面后重试。'))
    }
    void file.arrayBuffer().then((buffer) => worker.postMessage({ fileName: file.name, buffer }, [buffer])).catch(() => { window.clearTimeout(timeout); worker.terminate(); reject(new Error('Excel 文件读取失败。')) })
  })
}
