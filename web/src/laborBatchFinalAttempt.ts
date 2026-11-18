import { laborBatchFinalResultsBodies, mergeLaborBatchFieldResults, type LaborBatchFinalResultsBody, type LaborBatchFinalResultsValues } from './laborBatchFinalResults'
import { formatLaborBatchSummary, type LaborBatchResultItem } from './laborBatchResults'

type KeyedBody = LaborBatchFinalResultsBody & { requestId: string }
export type LaborBatchFinalAttempt = {
  operations: Array<{ body: KeyedBody; results: LaborBatchResultItem[] }>
}
const running = new WeakSet<LaborBatchFinalAttempt>()

export function createLaborBatchFinalAttempt(values: LaborBatchFinalResultsValues, recordIds: string[]): LaborBatchFinalAttempt {
  return {
    operations: laborBatchFinalResultsBodies(values, [...recordIds]).map((body) => ({
      body: { ...body, requestId: crypto.randomUUID() }, results: [],
    })),
  }
}

function operationResults(operation: LaborBatchFinalAttempt['operations'][number]) {
  return operation.body.recordIds.map((recordId) =>
    operation.results.find((item) => item.recordId === recordId)
      ?? { recordId, ok: false, error: '修改结果尚未确认，请使用原操作重试' },
  )
}

export function laborBatchFinalAttemptResults(attempt: LaborBatchFinalAttempt) {
  return mergeLaborBatchFieldResults(attempt.operations.map(operationResults))
}

export async function executeLaborBatchFinalAttempt(
  attempt: LaborBatchFinalAttempt,
  post: (body: KeyedBody) => Promise<{ results: LaborBatchResultItem[] }>,
  refresh: () => Promise<void>,
  onProgress: () => void = () => {},
) {
  if (running.has(attempt)) throw new Error('本次修改正在提交，请稍候。')
  running.add(attempt)
  try {
    for (const operation of attempt.operations) {
      if (operationResults(operation).every((item) => item.ok)) continue
      // Always send the original body. The server replays committed records within a partial batch.
      const response = await post(operation.body)
      if (!Array.isArray(response.results)) throw new Error('修改结果尚未确认，请使用原操作重试')
      operation.results = operation.body.recordIds.map((recordId) => {
        const previous = operation.results.find((item) => item.recordId === recordId && item.ok)
        const received = response.results.find((item) => item.recordId === recordId && typeof item.ok === 'boolean')
        return previous ?? received ?? { recordId, ok: false, error: '修改结果尚未确认，请使用原操作重试' }
      })
      onProgress()
    }
    const results = laborBatchFinalAttemptResults(attempt)
    if (results.some((item) => !item.ok)) throw new Error(formatLaborBatchSummary('修改', results))
    return results
  } finally {
    try { await refresh() } finally { running.delete(attempt) }
  }
}

export function restoreLaborBatchFinalAttempt(raw: string | null): LaborBatchFinalAttempt | null {
  if (!raw) return null
  try {
    const attempt = JSON.parse(raw) as LaborBatchFinalAttempt
    if (!Array.isArray(attempt.operations) || !attempt.operations.length) return null
    for (const { body, results } of attempt.operations) {
      if (!body || typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestId)
        || !Array.isArray(body.recordIds) || !body.recordIds.length || body.recordIds.some((id) => typeof id !== 'string')
        || (Object.prototype.hasOwnProperty.call(body, 'supplier')
          && (typeof body.supplier !== 'string' || !body.supplier.trim()))
        || !Array.isArray(results) || results.some((item) => !item || typeof item.recordId !== 'string' || typeof item.ok !== 'boolean')) return null
    }
    return attempt
  } catch { return null }
}
