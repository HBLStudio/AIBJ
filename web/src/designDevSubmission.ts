import { ApiError, RequestTimeoutError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'

const endpoint = '/api/labor-fee-confirmations/design-dev-orders'
export type SubmissionResult = { records: Array<{ orderId: string }> }
type Receipt = { state: 'absent' | 'pending' | 'completed'; records?: SubmissionResult['records'] }
type Transport = (url: string, init?: RequestInit) => Promise<unknown>
type Attempt = { signature: string; key: string; body?: FormData; unknown: boolean }

function confirmedResult(value: unknown): SubmissionResult | null {
  const records = (value as SubmissionResult | null)?.records
  return Array.isArray(records) && records.length > 0
    && records.every((item) => typeof item?.orderId === 'string' && item.orderId.length > 0)
    ? { records } : null
}

export function designDevSubmissionError(reason: unknown, pending: boolean) {
  if (!pending) return readableApiError(reason, '工费单提交失败，请保留原内容重试。')
  const retained = '原内容和本次提交编号已保留。'
  const verify = '请先核实本次结果，避免重新建单。'
  const request = (reason instanceof ApiError || reason instanceof RequestTimeoutError) && reason.requestId
    ? ` 请求 ID：${reason.requestId}` : ''
  if (reason instanceof RequestTimeoutError) return `等待提交结果超时，尚不能确认是否已创建。${retained}${verify}${request}`
  if ((reason instanceof ApiError && reason.status >= 500)
    || (reason instanceof TypeError && /fetch|network|load failed/i.test(reason.message))) {
    return `工费服务暂时不可用，尚不能确认本次结果。${retained}${verify}${request}`
  }
  const message = readableApiError(reason, '工费单提交失败，请保留原内容重试。')
  return `${message} ${retained}${verify}`
}

// A single modal owns a single attempt. An ambiguous attempt cannot be replaced
// by edited contents or a new key. Its prepared multipart body is also retained.
export class DesignDevSubmission {
  private attempt: Attempt | null = null
  private files = new WeakMap<Blob, number>()
  private fileSequence = 0
  get pending() { return Boolean(this.attempt?.unknown) }
  begin(items: unknown): Attempt {
    const signature = JSON.stringify(items, (_key, value) => {
      if (!(value instanceof Blob)) return value
      if (!this.files.has(value)) this.files.set(value, ++this.fileSequence)
      return { file: this.files.get(value) }
    })
    if (this.attempt && this.attempt.signature !== signature) {
      throw new Error('上次提交结果尚未确认，请恢复原内容后重试，避免重复建单。')
    }
    return this.attempt ??= { signature, key: globalThis.crypto.randomUUID(), unknown: false }
  }
  prepared(attempt: Attempt, body: FormData) { attempt.body ??= body }
  failed(attempt: Attempt, reason: unknown, requested: boolean) {
    if (attempt.unknown) return
    if (!requested || (reason instanceof ApiError && reason.status >= 400 && reason.status < 500
      && ![408, 409].includes(reason.status))) this.attempt = null
    else attempt.unknown = true
  }
  async verify(attempt = this.attempt, transport: Transport = requestJson): Promise<SubmissionResult | null> {
    if (!attempt) return null
    const receipt = await transport(`${endpoint}/submission-result`, {
      headers: { 'Idempotency-Key': attempt.key },
    }) as Receipt
    if (receipt?.state === 'completed') {
      const result = confirmedResult(receipt)
      if (!result) throw new Error('本次提交结果不完整，请保留原内容，联系管理员核对。')
      this.attempt = null
      return result
    }
    if (receipt?.state !== 'absent') throw new Error('本次工费单仍在处理或结果尚未确认，请稍后再次核实。')
    return null
  }
  async send(attempt: Attempt, transport: Transport = requestJson): Promise<SubmissionResult> {
    if (attempt.unknown) {
      const existing = await this.verify(attempt, transport)
      if (existing) return existing
    }
    if (!attempt.body) throw new Error('提交内容尚未准备好，请保留原内容重试。')
    // requestJson does not replay ambiguous writes. A later retry verifies first.
    const result = confirmedResult(await transport(endpoint, {
      method: 'POST', headers: { 'Idempotency-Key': attempt.key }, body: attempt.body,
    }))
    if (!result) throw new Error('工费单提交结果未确认，请先核实本次结果。')
    this.attempt = null
    return result
  }
}
