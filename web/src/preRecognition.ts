export const PRE_RECOGNITION_DESCRIPTION_LIMIT = 2_000

export type PreRecognitionStatus = 'pending' | 'waiting_ai' | 'completed' | 'failed'

export type PreRecognitionSnapshot = {
  jobId: string
  clientProductId: string
  status: PreRecognitionStatus
  outputResult: string | null
  lastError: string | null
}

export function preRecognitionFormDescription(output: string | null | undefined) {
  const trimmed = output?.trim() ?? ''
  if (!trimmed) return null
  return trimmed.slice(0, PRE_RECOGNITION_DESCRIPTION_LIMIT)
}

export function parsePreRecognitionSnapshot(value: unknown): PreRecognitionSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const jobId = typeof record.jobId === 'string' ? record.jobId.trim() : ''
  const clientProductId = typeof record.clientProductId === 'string' ? record.clientProductId.trim() : ''
  const status = record.status
  if (!jobId || !clientProductId) return null
  if (status !== 'pending' && status !== 'waiting_ai' && status !== 'completed' && status !== 'failed') return null
  const outputResult = typeof record.outputResult === 'string' ? record.outputResult : null
  const lastError = typeof record.lastError === 'string' ? record.lastError : null
  return { jobId, clientProductId, status, outputResult, lastError }
}

export function isPreRecognitionRunning(status: PreRecognitionStatus | 'idle', busy: boolean) {
  return busy || status === 'pending' || status === 'waiting_ai'
}

export const PRE_RECOGNITION_SUBMIT_BLOCKED = '有产品正在识别，完成后才能提交。'

export function preRecognitionButtonLabel(status: PreRecognitionStatus | 'idle', busy: boolean) {
  if (isPreRecognitionRunning(status, busy)) return '识别中'
  if (status === 'failed') return '重试'
  return 'AI识别'
}

export function preRecognitionHint(status: PreRecognitionStatus | 'idle') {
  if (status === 'pending' || status === 'waiting_ai') return '识别中，完成后会覆盖补充描述。'
  if (status === 'failed') return '识别失败，请重试。'
  if (status === 'completed') return '已写入补充描述。'
  return ''
}
