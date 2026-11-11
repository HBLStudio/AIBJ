import { openProductionImageExcel, type ProductionImageExcelWorkbook } from './productionImageExcel'

type Request =
  | { type: 'open'; fileName: string; buffer: ArrayBuffer }
  | { type: 'read'; sheet: string; region: string }

let workbook: ProductionImageExcelWorkbook | undefined
self.onmessage = async (event: MessageEvent<Request>) => {
  try {
    const request = event.data
    if (request.type === 'open') {
      workbook = undefined
      workbook = await openProductionImageExcel(request.fileName, request.buffer)
      self.postMessage({ ok: true, result: workbook.sheets })
    } else {
      if (!workbook) throw new Error('请先选择原Excel文件。')
      self.postMessage({ ok: true, result: await workbook.readRegion(request.sheet, request.region) })
    }
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : 'Excel读取失败，请核对文件后重试。' })
  }
}
