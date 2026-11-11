import { EXCEL_IMPORT_PARSE_TIMEOUT_MS, MAX_EXCEL_IMPORT_BYTES } from '../../shared/upload-limits'
import type { ProductionClipboardData } from './productionClipboardData'

export type ProductionImageExcelClient = {
  open: (file: File) => Promise<string[]>
  readRegion: (sheet: string, region: string) => Promise<ProductionClipboardData>
  close: () => void
}

/** Owns one background parser. No network requests, attachment staging, or saving. */
export function createProductionImageExcelClient(): ProductionImageExcelClient {
  let worker: Worker
  try { worker = new Worker(new URL('./productionImageExcel.worker.ts', import.meta.url), { type: 'module' }) }
  catch { throw new Error('无法启动Excel读取器，请刷新页面后重试。') }
  let closed = false
  let pending: { resolve: (result: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | undefined
  const finish = (error?: Error, result?: unknown) => {
    const current = pending
    pending = undefined
    if (!current) return
    clearTimeout(current.timer)
    if (error) current.reject(error)
    else current.resolve(result)
  }
  const close = (message = '已取消Excel读取，请重新选择文件。') => {
    closed = true
    worker.terminate()
    finish(new Error(message))
  }
  worker.onmessage = (event: MessageEvent<{ ok: boolean; error?: string; result?: unknown }>) => {
    if (closed) return
    finish(event.data.ok ? undefined : new Error(event.data.error || 'Excel读取失败，请核对文件和区域后重试。'), event.data.result)
  }
  worker.onerror = () => close('Excel读取器运行失败，请重新选择文件后重试。')
  worker.onmessageerror = () => close('Excel读取结果无法传输，请重新选择文件后重试。')
  const request = <T,>(send: () => Promise<void> | void): Promise<T> => {
    if (closed) return Promise.reject(new Error('Excel读取器已关闭，请重新选择文件。'))
    if (pending) return Promise.reject(new Error('Excel正在读取，请等待完成或取消。'))
    return new Promise<T>((resolve, reject) => {
      pending = {
        resolve: (result) => resolve(result as T), reject,
        timer: setTimeout(() => close('Excel解析超时，请拆分文件后重新选择。'), EXCEL_IMPORT_PARSE_TIMEOUT_MS),
      }
      try { void Promise.resolve(send()).catch(() => close('Excel文件读取失败，请重新选择文件。')) }
      catch { close('Excel文件读取失败，请重新选择文件。') }
    })
  }
  return {
    open(file) {
      if (!/\.xlsx$/i.test(file.name)) return Promise.reject(new Error('仅支持 .xlsx 文件，请先在Excel或WPS中另存为 .xlsx。'))
      if (file.size > MAX_EXCEL_IMPORT_BYTES) return Promise.reject(new Error('Excel文件不能超过128MB。'))
      return request<string[]>(async () => {
        const buffer = await file.arrayBuffer()
        if (!closed) worker.postMessage({ type: 'open', fileName: file.name, buffer }, [buffer])
      })
    },
    readRegion(sheet, region) { return request(() => { if (!closed) worker.postMessage({ type: 'read', sheet, region }) }) },
    close,
  }
}
