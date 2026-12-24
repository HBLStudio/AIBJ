import assert from 'node:assert/strict'
import test from 'node:test'
import { makePng } from '../../shared/test-image-bytes'
import type { ImportedProduct } from './quoteImport'
import { readableApiError } from './errorMessages'
import { IMAGE_FILE_UNREADABLE_MESSAGE } from './quoteProductImages'
import { createQuoteSubmissionSession, submitQuoteProducts } from './quoteCreation'

function product(id: string): ImportedProduct {
  return { id, sku: id, productionRequirement: `描述 ${id}`, customer: '测试客户', material: 'S925', style: '戒指', source: 'image', images: [{ id, name: `${id}.png`, url: 'blob:test', file: new File([new Uint8Array(makePng(64, 64))], `${id}.png`, { type: 'image/png' }) }] }
}

test('optional supplier note is submitted and protected during uncertain retries', async (t) => {
  const draft = { ...product('NOTE'), supplierNote: '  保留\n银胚  ' }
  let submitted: Record<string, unknown> = {}
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    submitted = JSON.parse(String((init.body as FormData).get('products')))[0]
    throw new TypeError('network interrupted')
  })
  const session = createQuoteSubmissionSession()
  await submitQuoteProducts([draft], session)
  assert.equal(submitted.supplierNote, '保留\n银胚')
  const result = await submitQuoteProducts([{ ...draft, supplierNote: '修改备注' }], session)
  assert.match(result.failures[0].message, /上次提交结果尚未确认/)
})

test('one rejected product does not prevent other products from being created', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const form = init.body as FormData
    const products = JSON.parse(String(form.get('products'))) as Array<{ sku: string }>
    calls.push(...products.map((item) => item.sku))
    if (products.some((item) => item.sku === 'BAD')) return Response.json({ error: 'image_type_invalid' }, { status: 415, headers: { 'x-request-id': 'req-bad-image' } })
    return Response.json({ records: [{ localId: `local-${products[0].sku}`, recordId: null, status: 'pending' }] })
  })
  const result = await submitQuoteProducts([product('GOOD-1'), product('BAD'), product('GOOD-2')])
  assert.equal(result.quotes.length, 2)
  assert.deepEqual(calls, ['GOOD-1', 'BAD', 'GOOD-2'])
  assert.equal(result.failures[0].productId, 'BAD')
  assert.equal(result.failures[0].index, 2)
  assert.equal(result.failures[0].requestId, 'req-bad-image')
  assert.match(result.failures[0].message, /图片格式/)
  assert.match(result.failures[0].message, /BAD.png/)
})

test('CAD is optional and sent under its own field without mixing product images', async (t) => {
  const calls: Array<{ imageFields: string[]; cadImageFields: string[] }> = []
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const form = init.body as FormData
    const [item] = JSON.parse(String(form.get('products')))
    calls.push(item)
    assert.equal(item.imageFields.length, 1)
    assert.equal((form.get(item.imageFields[0]) as File).name, `${item.sku}.png`)
    if (item.cadImageFields.length) assert.equal((form.get(item.cadImageFields[0]) as File).name, 'cad.png')
    return Response.json({ records: [{ localId: item.sku }] })
  })
  const cad = { ...product('CAD'), cadImages: [{ ...product('drawing').images[0], name: 'cad.png' }] }
  const result = await submitQuoteProducts([cad, product('EMPTY-CAD')])
  assert.deepEqual(result.savedProductIds, ['CAD', 'EMPTY-CAD'])
  assert.deepEqual(calls.map((item) => item.cadImageFields.length), [1, 0])
})

test('invalid fields and image preparation failures stay local to their product and identify the image', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const [item] = JSON.parse(String((init.body as FormData).get('products')))
    calls.push(item.sku)
    return Response.json({ records: [{ localId: item.sku }] })
  })
  const invalidFields = { ...product('FIELDS'), customer: '' }
  const invalidImage = product('IMAGE')
  invalidImage.images[0].file = new File(['not an image'], 'IMAGE.png', { type: 'image/png' })
  const result = await submitQuoteProducts([invalidFields, product('GOOD'), invalidImage, product('LAST')])
  assert.deepEqual(calls, ['GOOD', 'LAST'])
  assert.deepEqual(result.savedProductIds, ['GOOD', 'LAST'])
  assert.match(result.failures[0].message, /客户名称/)
  assert.match(result.failures[1].message, /图片「IMAGE.png」.*格式无法识别/)
  assert.equal(result.failures[1].index, 3)
})

test('retry submits only retained failures, preserving original order and batch identity', async (t) => {
  const session = createQuoteSubmissionSession()
  const calls: Array<{ sku: string; key: string; batch: string; sequence: string }> = []
  let rejectBad = true
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const headers = new Headers(init.headers)
    const [item] = JSON.parse(String((init.body as FormData).get('products')))
    calls.push({ sku: item.sku, key: headers.get('idempotency-key')!, batch: headers.get('x-quote-upload-batch')!, sequence: headers.get('x-quote-upload-seq')! })
    if (item.sku === 'BAD' && rejectBad) return Response.json({ error: 'image_type_invalid', details: 'bad-file.png' }, { status: 415 })
    return Response.json({ records: [{ localId: item.sku }] })
  })
  const products = [product('FIRST'), product('BAD'), product('LAST')]
  const first = await submitQuoteProducts(products, session)
  rejectBad = false
  const next = await submitQuoteProducts(products.filter((item) => !first.savedProductIds.includes(item.id)), session)
  assert.deepEqual(calls.map((call) => call.sku), ['FIRST', 'BAD', 'LAST', 'BAD'])
  assert.deepEqual(calls.map((call) => call.sequence), ['1', '2', '3', '2'])
  assert.equal(new Set(calls.map((call) => call.batch)).size, 1)
  assert.notEqual(calls[1].key, calls[3].key)
  assert.deepEqual(next.savedProductIds, ['BAD'])
  assert.equal(next.failures.length, 0)
})

test('an unconfirmed response retries the identical payload and key instead of duplicating a quote', async (t) => {
  const session = createQuoteSubmissionSession()
  const keys: string[] = []
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    keys.push(new Headers(init.headers).get('idempotency-key')!)
    calls += 1
    return Response.json(calls === 1 ? { records: [] } : { records: [{ localId: 'already-saved' }] })
  })
  const item = product('RETRY')
  const first = await submitQuoteProducts([item], session)
  assert.equal(first.failures.length, 1)
  assert.equal(first.quotes.length, 0)
  const edited = await submitQuoteProducts([{ ...item, customer: 'changed' }], session)
  assert.match(edited.failures[0].message, /上次提交结果尚未确认/)
  assert.equal(calls, 1)
  const next = await submitQuoteProducts([item], session)
  assert.deepEqual(next.savedProductIds, ['RETRY'])
  assert.equal(keys[0], keys[1])
  assert.equal(next.quotes[0].localId, 'already-saved')
})

test('a disconnected product does not block later products and manual retry reuses its original files and key', async (t) => {
  const session = createQuoteSubmissionSession()
  const attempts: Array<{ sku: string; key: string; file: File }> = []
  let disconnected = true
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const form = init.body as FormData
    const [item] = JSON.parse(String(form.get('products')))
    attempts.push({ sku: item.sku, key: new Headers(init.headers).get('idempotency-key')!, file: form.get(item.imageFields[0]) as File })
    if (item.sku === 'OFFLINE' && disconnected) throw new TypeError('Failed to fetch')
    return Response.json({ records: [{ localId: `local-${item.sku}` }] })
  })
  const items = [product('FIRST'), product('OFFLINE'), product('LAST')]
  const first = await submitQuoteProducts(items, session)
  assert.deepEqual(first.savedProductIds, ['FIRST', 'LAST'])
  assert.equal(first.failures[0].productId, 'OFFLINE')
  assert.match(first.failures[0].message, /网络连接中断.*保存结果待确认/)
  disconnected = false
  const next = await submitQuoteProducts([items[1]], session)
  assert.deepEqual(next.savedProductIds, ['OFFLINE'])
  const retries = attempts.filter((attempt) => attempt.sku === 'OFFLINE')
  assert.equal(retries.length, 4)
  assert.equal(new Set(retries.map((attempt) => attempt.key)).size, 1)
  for (const retry of retries) {
    assert.equal(retry.file.name, 'OFFLINE.png')
    assert.deepEqual(await retry.file.arrayBuffer(), await retries[0].file.arrayBuffer())
  }
})

test('translates NotReadableError on quote image submission into Chinese guidance', async () => {
  const draft = product('EXPIRED')
  const expired = new File([new Uint8Array(makePng(64, 64))], 'a1817420280fe29d40beeb5ea61c16de.jpg', { type: 'image/jpeg' })
  const failRead = async () => {
    throw new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError')
  }
  Object.defineProperty(expired, 'slice', { value: () => ({ arrayBuffer: failRead }) })
  draft.images = [{ id: 'expired-1', name: expired.name, url: 'blob:expired', file: expired }]
  const result = await submitQuoteProducts([draft])
  assert.equal(result.savedProductIds.length, 0)
  assert.equal(result.failures.length, 1)
  assert.equal(result.failures[0].message, `图片「${expired.name}」：${IMAGE_FILE_UNREADABLE_MESSAGE}`)
  assert.doesNotMatch(result.failures[0].message, /The requested file could not be read/)
  assert.equal(
    readableApiError(new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError'), '失败'),
    IMAGE_FILE_UNREADABLE_MESSAGE,
  )
})
