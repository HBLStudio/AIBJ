import assert from 'node:assert/strict'
import test from 'node:test'
import { createLaborBatchFinalAttempt, executeLaborBatchFinalAttempt, laborBatchFinalAttemptResults, restoreLaborBatchFinalAttempt } from './laborBatchFinalAttempt'

test('mixed field failure refreshes successes and retries only the unfinished operation with the original key', async () => {
  const attempt = createLaborBatchFinalAttempt({ finalPrice: '0.5', finalPriceOperation: 'add', finalPlateFee: '8' }, ['a'])
  let price = 10
  let plate = 2
  let refreshes = 0
  let fail = true
  const keys: string[] = []
  const post = async (body: typeof attempt.operations[number]['body']) => {
    keys.push(body.requestId)
    if (body.finalPrice !== undefined) price += body.finalPrice
    else if (fail) throw new Error('network lost')
    else plate = body.finalPlateFee!
    return { results: [{ recordId: 'a', ok: true }] }
  }
  const refresh = async () => { refreshes++ }
  await assert.rejects(() => executeLaborBatchFinalAttempt(attempt, post, refresh), /network lost/)
  assert.equal(price, 10.5)
  assert.equal(refreshes, 1)
  assert.equal(laborBatchFinalAttemptResults(attempt)[0].ok, false)
  fail = false
  await executeLaborBatchFinalAttempt(attempt, post, refresh)
  assert.equal(price, 10.5)
  assert.equal(plate, 8)
  assert.deepEqual(keys, [attempt.operations[0].body.requestId, attempt.operations[1].body.requestId, attempt.operations[1].body.requestId])
})

test('lost response survives serialization with unchanged key and body, and omits acknowledged operations', async () => {
  const attempt = createLaborBatchFinalAttempt({ finalPrice: '0.5', finalPriceOperation: 'add' }, ['a', 'b'])
  let requested: unknown
  await assert.rejects(() => executeLaborBatchFinalAttempt(attempt, async (body) => {
    requested = structuredClone(body)
    throw new Error('lost response')
  }, async () => {}))
  const restored = JSON.parse(JSON.stringify(attempt))
  await executeLaborBatchFinalAttempt(restored, async (body) => {
    assert.deepEqual(body, requested)
    return { results: [{ recordId: 'a', ok: true }, { recordId: 'b', ok: true }] }
  }, async () => {})
  await executeLaborBatchFinalAttempt(restored, async () => { throw new Error('should not resend') }, async () => {})
  assert.equal(laborBatchFinalAttemptResults(restored).every((item) => item.ok), true)
})

test('missing results remain unknown and per-record failures preserve successes until replay', async () => {
  const attempt = createLaborBatchFinalAttempt({ finalPrice: '0.5', finalPriceOperation: 'sub' }, ['a', 'b'])
  await assert.rejects(() => executeLaborBatchFinalAttempt(attempt, async () => ({ results: [{ recordId: 'a', ok: true }] }), async () => {}))
  assert.deepEqual(laborBatchFinalAttemptResults(attempt).map((item) => [item.recordId, item.ok]), [['a', true], ['b', false]])
  await executeLaborBatchFinalAttempt(attempt, async () => ({ results: [{ recordId: 'a', ok: true }, { recordId: 'b', ok: true }] }), async () => {})
  assert.equal(laborBatchFinalAttemptResults(attempt).every((item) => item.ok), true)
})

test('concurrent execute cannot submit a second delta, and refresh errors do not discard a receipt', async () => {
  const attempt = createLaborBatchFinalAttempt({ finalPrice: '0.5', finalPriceOperation: 'add' }, ['a'])
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  const first = executeLaborBatchFinalAttempt(attempt, async () => {
    await wait
    return { results: [{ recordId: 'a', ok: true }] }
  }, async () => { throw new Error('refresh failed') })
  await assert.rejects(() => executeLaborBatchFinalAttempt(attempt, async () => { throw new Error('duplicate write') }, async () => {}), /正在提交/)
  release()
  await assert.rejects(() => first, /refresh failed/)
  await executeLaborBatchFinalAttempt(attempt, async () => { throw new Error('receipt was lost') }, async () => {})
})

test('supplier is attached only to the first split operation and survives recovery', async () => {
  const attempt = createLaborBatchFinalAttempt({
    supplier: '供应商甲',
    finalPrice: '0.5',
    finalPriceOperation: 'add',
    finalPlateFee: '8',
  } as never, ['a'])
  assert.equal(attempt.operations.length, 2)
  assert.equal(attempt.operations[0]?.body.supplier, '供应商甲')
  assert.equal(attempt.operations[1]?.body.supplier, undefined)
  const restored = restoreLaborBatchFinalAttempt(JSON.stringify(attempt))
  assert.ok(restored)
  assert.deepEqual(restored?.operations, attempt.operations)
  const sent: Array<typeof attempt.operations[number]['body']> = []
  await executeLaborBatchFinalAttempt(restored!, async (body) => {
    sent.push(structuredClone(body))
    return { results: [{ recordId: 'a', ok: true }] }
  }, async () => {})
  assert.equal(sent[0]?.supplier, '供应商甲')
  assert.equal(sent[1]?.supplier, undefined)
})

test('recovery rejects a persisted blank or non-string supplier', () => {
  const attempt = createLaborBatchFinalAttempt({ finalPrice: '1' }, ['a'])
  const blank = structuredClone(attempt)
  blank.operations[0]!.body = { ...blank.operations[0]!.body, supplier: ' ' }
  assert.equal(restoreLaborBatchFinalAttempt(JSON.stringify(blank)), null)
  const invalid = structuredClone(attempt)
  invalid.operations[0]!.body = { ...invalid.operations[0]!.body, supplier: 123 as never }
  assert.equal(restoreLaborBatchFinalAttempt(JSON.stringify(invalid)), null)
})
