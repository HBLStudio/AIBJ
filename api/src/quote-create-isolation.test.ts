import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Pool } from 'pg'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { readQuoteCreationBatch } from './quote-creation-batch.js'

test('batch headers require one product, UUID and bounded sequence', () => {
  const id = '10000000-0000-4000-8000-000000000001'
  assert.equal(readQuoteCreationBatch(undefined, undefined, 2), undefined)
  assert.deepEqual(readQuoteCreationBatch(id, '21', 1), { id, sequence: 21 })
  for (const [batch, sequence, count] of [[id, '0', 1], [id, '101', 1], [id, '1', 2], ['bad', '1', 1], [id, undefined, 1]] as const) {
    assert.throws(() => readQuoteCreationBatch(batch, sequence, count), /quote_creation_batch_invalid/)
  }
})

test('independent product requests reject one image, save the others in original order and replay without duplicates', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-create-isolation-'))
  type Stored = { id: string; owner_id: string; status: string; payload: unknown; sync_status: string; upload_batch_id: string; upload_seq: number; created_at: Date }
  const quotes = new Map<string, Stored>()
  const requests = new Map<string, { owner_union_id: string; request_fingerprint: string; quote_ids: string[] }>()
  const assets: string[] = []
  const notes: unknown[][] = []
  let commits = 0
  let outboxCount = 0
  let design = true
  const client = { query: async (sql: string, values: unknown[] = []) => {
    if (sql === 'COMMIT') commits += 1
    if (sql.includes('FOR SHARE OF u, ra')) {
      assert.deepEqual(values, ['sales-user', 'sales-union'])
      return { rows: design ? [{ id: 'sales-user' }] : [] }
    }
    if (sql.includes('INSERT INTO quote_creation_requests')) {
      const [key, owner, fingerprint] = values as string[]
      if (requests.has(key)) return { rows: [] }
      const row = { owner_union_id: owner, request_fingerprint: fingerprint, quote_ids: [] }
      requests.set(key, row)
      return { rows: [row] }
    }
    if (sql.includes('FROM quote_creation_requests')) return { rows: [requests.get(String(values[0]))] }
    if (sql.includes('UPDATE quote_creation_requests')) requests.get(String(values[0]))!.quote_ids = values[1] as string[]
    if (sql.includes('SELECT created_at FROM quotes')) return { rows: [...quotes.values()].filter((quote) => quote.upload_batch_id === values[0] && quote.owner_id === values[1]) }
    if (sql.includes('INSERT INTO file_assets')) assets.push(String(values[3]))
    if (sql.includes('INSERT INTO quote_comments')) notes.push(values)
    if (sql.includes('INSERT INTO quotes')) {
      const [id, owner, payload, batch, sequence, time] = values
      quotes.set(String(id), { id: String(id), owner_id: String(owner), status: 'business_confirmation', payload, sync_status: 'pending', upload_batch_id: String(batch), upload_seq: Number(sequence), created_at: time as Date })
    }
    if (sql.includes('INSERT INTO outbox_messages')) { outboxCount += 1; return { rows: [{ id: `outbox-${outboxCount}` }] } }
    return { rows: [], rowCount: 1 }
  }, release() {} }
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'sales-union', user_id: 'sales-user', name: '测试业务员' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
    if (sql.includes('FROM quotes q')) return { rows: [quotes.get(String(values[0]))].filter(Boolean) }
    return { rows: [] }
  }, connect: async () => client } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: dataDir }), pool)
  const batchId = '10000000-0000-4000-8000-000000000001'
  const submit = async (sequence: number, buffer: Buffer, name: string, type: string, cad = false) => {
    const form = new FormData()
    form.append('image', new Blob([new Uint8Array(buffer)], { type }), name)
    if (cad) form.append('cad', new Blob([new Uint8Array(makePng(64, 64))], { type: 'image/png' }), 'cad.png')
    form.append('products', JSON.stringify([{ description: '测试描述', material: 'S925', style: '戒指', customer: '测试客户', sku: `SKU-${sequence}`, supplierNote: sequence === 1 ? '  备注\n保留换行  ' : '', imageFields: ['image'], cadImageFields: cad ? ['cad'] : [] }]))
    const request = new Request('http://localhost/api/quotes', { method: 'POST', body: form })
    return app.inject({ method: 'POST', url: '/api/quotes', headers: { 'content-type': request.headers.get('content-type')!, cookie: 'test_session=test', 'idempotency-key': `product-${sequence}`, 'x-quote-upload-batch': batchId, 'x-quote-upload-seq': String(sequence) }, payload: Buffer.from(await request.arrayBuffer()) })
  }
  try {
    const first = await submit(1, makePng(64, 64), 'first.jpg', 'application/octet-stream', true)
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().records[0].quote.images.length, 1)
    assert.equal(first.json().records[0].quote.cadImages.length, 1)
    assert.equal(first.json().records[0].quote.cadImages[0].name, 'cad.png')
    assert.notEqual(first.json().records[0].quote.images[0].id, first.json().records[0].quote.cadImages[0].id)
    design = false
    const denied = await submit(4, makePng(64, 64), 'denied.png', 'image/png', true)
    assert.equal(denied.statusCode, 403, denied.body)
    assert.equal(denied.json().error, 'quote_cad_upload_forbidden')
    assert.equal(quotes.size, 1)
    assert.equal(assets.length, 2)
    assert.equal(outboxCount, 1)
    const bad = await submit(2, Buffer.from('invalid image'), 'bad.png', 'image/png')
    assert.equal(bad.statusCode, 415)
    assert.equal(bad.json().details, 'bad.png')
    const last = await submit(3, makePng(64, 64), 'last.png', 'text/plain')
    assert.equal(last.statusCode, 200, last.body)
    assert.equal(quotes.size, 2)
    assert.deepEqual([...quotes.values()].map((quote) => quote.upload_seq), [1, 3])
    assert.equal(new Set([...quotes.values()].map((quote) => new Date(quote.created_at).toISOString())).size, 1)
    assert.deepEqual(assets, ['image/png', 'image/png', 'image/png'])
    const savedFields = ([...quotes.values()][0].payload as { fields: Record<string, unknown> }).fields
    assert.equal((savedFields.产品图片 as unknown[]).length, 1)
    assert.equal((savedFields.CAD图 as unknown[]).length, 1)
    const replay = await submit(1, makePng(64, 64), 'first.jpg', 'application/octet-stream', true)
    assert.equal(replay.statusCode, 200, replay.body)
    assert.equal(replay.json().records[0].localId, first.json().records[0].localId)
    assert.equal(quotes.size, 2)
    assert.equal(outboxCount, 2)
    assert.equal(commits, 3)
    assert.equal(notes.length, 1)
    assert.ok(notes[0].includes('备注\n保留换行'))
    assert.ok(notes[0].includes('sales-union'))
    const changedCad = await submit(1, makePng(64, 64), 'first.jpg', 'application/octet-stream')
    assert.equal(changedCad.statusCode, 409)
    assert.equal(changedCad.json().error, 'quote_creation_idempotency_key_reused')
    assert.equal(quotes.size, 2)
  } finally {
    await app.close()
    assert.ok(path.resolve(dataDir).startsWith(path.resolve(os.tmpdir()) + path.sep))
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})
