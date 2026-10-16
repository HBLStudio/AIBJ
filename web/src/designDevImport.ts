import { EXCEL_IMPORT_PARSE_TIMEOUT_MS, MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import type { ImportedDesignDevOrder } from './designDevImportCore'
import { releaseDraftImage } from './quoteImport'

export type { ExcelProductionOrderOrigin, ImportedDesignDevOrder } from './designDevImportCore'
export {
  DESIGN_DEV_TEMPLATE_FILE_NAME,
  DESIGN_DEV_TEMPLATE_PATH,
  MAX_DESIGN_DEV_IMPORT_ORDERS,
  QUOTER_TEMPLATE_FILE_NAME,
  QUOTER_TEMPLATE_PATH,
} from './designDevImportCore'

export function releaseDesignDevOrders(orders: ImportedDesignDevOrder[]) {
  orders.forEach((order) => {
    order.images.forEach(releaseDraftImage)
    order.packagingImages.forEach(releaseDraftImage)
    order.cadImages.forEach(releaseDraftImage)
  })
}

export function parseDesignDevOrders(file: File): Promise<{ orders: ImportedDesignDevOrder[]; warnings: string[] }> {
  if (file.size > MAX_EXCEL_IMPORT_BYTES) return Promise.reject(new Error(excelImportFileTooLargeMessage()))
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./designDevImport.worker.ts', import.meta.url), { type: 'module' })
    } catch (error) {
      reject(new Error(`Excel 解析器无法启动：${error instanceof Error ? error.message : '请刷新页面后重试。'}`))
      return
    }
    const timeout = window.setTimeout(() => { worker.terminate(); reject(new Error('Excel 解析超时，请拆分文件后重试。')) }, EXCEL_IMPORT_PARSE_TIMEOUT_MS)
    worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: { orders: ImportedDesignDevOrder[]; warnings: string[] }; error?: string }>) => {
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
    void file.arrayBuffer().then((buffer) => worker.postMessage({ fileName: file.name, buffer }, [buffer])).catch(() => {
      window.clearTimeout(timeout)
      worker.terminate()
      reject(new Error('Excel 文件读取失败。'))
    })
  })
}
