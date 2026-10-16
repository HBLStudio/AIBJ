import { parseDesignDevOrdersBuffer } from './designDevImportCore'

type WorkerRequest = { fileName: string; buffer: ArrayBuffer }

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  try {
    const result = await parseDesignDevOrdersBuffer(event.data.fileName, event.data.buffer)
    self.postMessage({ ok: true, result })
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : 'Excel 导入失败，请检查模板。',
    })
  }
}
