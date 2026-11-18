import type { SystemMonitoringSnapshot } from '../../shared/system-monitoring'
import { ApiError, fetchWithTimeout, RequestTimeoutError } from './apiClient'
import { isMonitoringSnapshot } from './OperationsMonitoringModel'

export async function readSystemMonitoring(signal: AbortSignal): Promise<SystemMonitoringSnapshot> {
  const response = await fetchWithTimeout('/api/admin/system-monitoring', { signal, cache: 'no-store' }, 8000)
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)
    throw new ApiError('监控读取失败', response.status, null, null)
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error('invalid_monitoring_response')
  // The caller's deadline includes the response body, not only headers.
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 512 * 1024) { cancel(); throw new Error('invalid_monitoring_response') }
      chunks.push(value)
    }
    if (signal.aborted) throw signal.reason ?? new RequestTimeoutError()
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isMonitoringSnapshot(payload)) throw new Error('invalid_monitoring_response')
    return payload
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
