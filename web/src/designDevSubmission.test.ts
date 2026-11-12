import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, RequestTimeoutError } from './apiClient'
import { DesignDevSubmission, designDevSubmissionError } from './designDevSubmission'

const order = { sku: 'SKU-1', images: [] }
const saved = { records: [{ orderId: 'saved-1' }] }

test('unknown result checks read-only receipt before replay, preserving body and key', async () => {
  const submission = new DesignDevSubmission()
  const attempt = submission.begin([order])
  const body = new FormData()
  body.append('orders', 'original-content')
  submission.prepared(attempt, body)
  submission.failed(attempt, new RequestTimeoutError(), true)
  assert.equal(submission.pending, true)
  assert.throws(() => submission.begin([{ ...order, sku: 'CHANGED' }]), /恢复原内容/)
  const calls: string[] = []
  const result = await submission.send(attempt, async (url, init) => {
    calls.push(String(init?.method ?? 'GET'))
    assert.equal(new Headers(init?.headers).get('Idempotency-Key'), attempt.key)
    if (!init?.method) return { state: 'absent' }
    assert.equal(init.body, body)
    return saved
  })
  assert.deepEqual(calls, ['GET', 'POST'])
  assert.deepEqual(result, saved)
  assert.equal(submission.pending, false)
})

test('committed receipt after lost response returns original result without another create', async () => {
  const submission = new DesignDevSubmission()
  const attempt = submission.begin([order])
  submission.prepared(attempt, new FormData())
  submission.failed(attempt, new ApiError('gateway', 502, null, null), true)
  const result = await submission.send(attempt, async (_url, init) => {
    assert.equal(init?.method, undefined)
    return { state: 'completed', ...saved }
  })
  assert.deepEqual(result, saved)
})

test('failed verification blocks writes and preserves original retry identity', async () => {
  const submission = new DesignDevSubmission()
  const attempt = submission.begin([order])
  submission.prepared(attempt, new FormData())
  submission.failed(attempt, new RequestTimeoutError(), true)
  await assert.rejects(submission.send(attempt, async (_url, init) => {
    assert.equal(init?.method, undefined)
    throw new ApiError('gateway', 503, null, 'req-1')
  }))
  assert.equal(submission.begin([order]), attempt)
  assert.equal(submission.pending, true)
})

test('validation rejection allows correction; an earlier unknown result never loses its key', () => {
  const submission = new DesignDevSubmission()
  let attempt = submission.begin([order])
  submission.failed(attempt, new ApiError('invalid', 400, 'design_dev_orders_invalid', null), true)
  attempt = submission.begin([{ ...order, sku: 'CORRECTED' }])
  submission.failed(attempt, new RequestTimeoutError(), true)
  submission.failed(attempt, new ApiError('invalid', 403, 'design_dev_order_forbidden', null), true)
  assert.equal(submission.pending, true)
  assert.throws(() => submission.begin([order]), /恢复原内容/)
})

test('replacing an attachment with the same name cannot silently reuse an unknown submission', () => {
  const submission = new DesignDevSubmission()
  const original = new File(['image-A'], 'product.png')
  const items = [{ ...order, images: [{ file: original }] }]
  const attempt = submission.begin(items)
  submission.failed(attempt, new RequestTimeoutError(), true)
  assert.equal(submission.begin([{ ...order, images: [{ file: original }] }]), attempt)
  assert.throws(() => submission.begin([{ ...order, images: [{ file: new File(['image-B'], 'product.png') }] }]), /恢复原内容/)
})

test('service interruption is distinguished from a correctable input rejection', () => {
  for (const reason of [new RequestTimeoutError(), new TypeError('Failed to fetch'), new ApiError('gateway', 502, null, 'req-safe')]) {
    const message = designDevSubmissionError(reason, true)
    assert.match(message, /尚不能确认/)
    assert.match(message, /原内容和本次提交编号已保留/)
    assert.match(message, /核实本次结果/)
    assert.doesNotMatch(message, /资料.*无效|格式.*错误/)
  }
  const invalid = designDevSubmissionError(new ApiError('invalid', 400, 'design_dev_orders_invalid', 'req-safe'), false)
  assert.match(invalid, /检查 SKU/)
  assert.match(invalid, /req-safe/)
  assert.doesNotMatch(invalid, /服务暂时不可用|尚不能确认/)
})

test('attachment preparation failure does not claim an unknown server submission or retained key', () => {
  const submission = new DesignDevSubmission()
  const attempt = submission.begin([order])
  const reason = new TypeError('Failed to fetch')
  submission.failed(attempt, reason, false)
  assert.equal(submission.pending, false)
  assert.doesNotMatch(designDevSubmissionError(reason, submission.pending), /提交编号已保留|核实本次结果|工费服务暂时不可用/)
})

test('unknown response timeout preserves its request tracing identifier', () => {
  assert.match(designDevSubmissionError(new RequestTimeoutError('timeout-receipt-1'), true), /请求 ID：timeout-receipt-1/)
})

test('unconfirmed and malformed recovery receipts cannot authorize another create', async () => {
  for (const receipt of [{ state: 'pending' }, {}, { state: 'completed', records: [] }]) {
    const submission = new DesignDevSubmission()
    const attempt = submission.begin([order])
    submission.prepared(attempt, new FormData())
    submission.failed(attempt, new RequestTimeoutError(), true)
    await assert.rejects(submission.send(attempt, async (_url, init) => {
      assert.equal(init?.method, undefined)
      return receipt
    }))
    assert.equal(submission.begin([order]), attempt)
  }
})
