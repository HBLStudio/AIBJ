import assert from 'node:assert/strict'
import test from 'node:test'
import { submitQuoteReviewBatch } from './quoteBatchSubmitReview'
import type { BatchSubmitReviewItem } from './QuoteBatchSubmitReviewDialog'

const items: BatchSubmitReviewItem[] = Array.from({ length: 8 }, (_, index) => ({
  recordId: `quote-${index}`, item: `款式${index}`, customer: '客户', style: '戒指', material: '银',
  status: '业务确认', targetUnionId: 'quoter', targetName: '报价员',
}))

test('urgent batch keeps bounded in-flight requests and input order despite mixed completion order', async (t) => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let active = 0
  let peak = 0
  const seen = new Set<string>()
  globalThis.fetch = async (url, init) => {
    assert.equal(init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(init.body)), { action: 'submit_review', targetUnionId: 'selected-quoter', urgent: true })
    const id = String(url).split('/').at(-2)!
    assert.equal(seen.has(id), false)
    seen.add(id)
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, id.endsWith('0') ? 30 : 2))
    active--
    return new Response(JSON.stringify(id.endsWith('3') ? { error: 'quote_action_forbidden' } : { ok: true }), {
      status: id.endsWith('3') ? 403 : 200,
    })
  }
  const result = await submitQuoteReviewBatch(items, 'selected-quoter', true)
  assert.equal(peak, 3)
  assert.equal(seen.size, items.length)
  assert.deepEqual(result.submittedIds, items.filter((item) => item.recordId !== 'quote-3').map((item) => item.recordId))
  assert.deepEqual(result.failures.map((failure) => failure.recordId), ['quote-3'])
  assert.ok(result.failures[0]?.message)
})

test('expired login retains every failure and empty batch sends no requests', async (t) => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return new Response(JSON.stringify({ error: 'unauthenticated' }), { status: 401 })
  }
  assert.deepEqual(await submitQuoteReviewBatch([], 'quoter', false), { submittedIds: [], failures: [] })
  assert.equal(calls, 0)
  const result = await submitQuoteReviewBatch(items, 'quoter', false)
  assert.equal(calls, items.length)
  assert.deepEqual(result.submittedIds, [])
  assert.deepEqual(result.failures.map((failure) => failure.recordId), items.map((item) => item.recordId))
  assert.ok(result.failures.every((failure) => failure.message.includes('登录')))
})

test('slow success reconciliation keeps its worker slot without resending the write', { timeout: 3000 }, async (t) => {
  const original = globalThis.fetch
  let releaseReads!: () => void
  let markReadsStarted!: () => void
  const gate = new Promise<void>((resolve) => { releaseReads = resolve })
  const readsStarted = new Promise<void>((resolve) => { markReadsStarted = resolve })
  t.after(() => { releaseReads(); globalThis.fetch = original })
  const writes = new Map<string, number>()
  let reads = 0
  globalThis.fetch = async (url, init) => {
    const id = String(url).split('/').at(init?.method === 'POST' ? -2 : -1)!
    if (init?.method === 'POST') {
      writes.set(id, (writes.get(id) ?? 0) + 1)
      return new Response(JSON.stringify({ error: 'gateway_timeout' }), { status: 504 })
    }
    if (++reads === 3) markReadsStarted()
    await gate
    return new Response(JSON.stringify({ status: '报价审核' }))
  }
  const pending = submitQuoteReviewBatch(items, 'quoter', false)
  await readsStarted
  // All first three writes finished, but their state checks still occupy all slots.
  assert.equal(writes.size, 3)
  assert.equal(reads, 3)
  releaseReads()
  const result = await pending
  assert.deepEqual(result, { submittedIds: items.map((item) => item.recordId), failures: [] })
  assert.equal(reads, items.length)
  assert.ok([...writes.values()].every((attempts) => attempts === 1))
})
