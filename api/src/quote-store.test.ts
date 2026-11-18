import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { MIN_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits.js'
import { ONE_BY_ONE_PNG } from '../../shared/test-image-bytes.js'

function testImageBuffer(label = 'image') {
  return Buffer.concat([Buffer.from(label), Buffer.alloc(MIN_IMAGE_UPLOAD_BYTES)])
}
import { createLocalQuotes, normalizeQuoteImageMetadata, personName, personUnionId, preferPersonWithUnionId, quoteApprovalSyncFields, quoteRowFromDb, quoteStatusSyncFields, readLocalQuoteAsset, updateLocalQuoteFieldsInFeishu } from './quote-store.js'
import { personUnionIdSql } from './quote-store-records.js'
import { applyUploadedImageTokens, mergeImages, shouldKeepLocalProductImages } from './quote-store-formatters.js'
import { hasQuoteQuoter } from './quote-store-records.js'

test('reads a local quote asset and returns null when the file is missing', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-asset-'))
  const quoteId = 'quote-local-1'
  const assetId = 'asset-local-1'
  const storagePath = 'quote-assets/quote-local-1/asset-local-1-image.png'
  const payload = { fields: { 产品图片: [{ asset_id: assetId, name: 'image.png' }] } }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quotes')) {
        return { rows: [{ id: quoteId, feishu_record_id: null, status: 'business_confirmation', payload, updated_at: new Date() }], rowCount: 1 }
      }
      if (sql.includes('FROM file_assets')) {
        return { rows: [{ storage_path: storagePath, content_type: 'image/png', original_name: 'image.png' }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
  } as never
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir })
  try {
    assert.equal(await readLocalQuoteAsset(pool, config, quoteId, assetId), null)
    const absolutePath = path.join(dataDir, storagePath)
    await fs.mkdir(path.dirname(absolutePath), { recursive: true })
    await fs.writeFile(absolutePath, Buffer.from('png-bytes'))
    const local = await readLocalQuoteAsset(pool, config, quoteId, assetId)
    assert.equal(local?.contentType, 'image/png')
    assert.equal(local?.filename, 'image.png')
    assert.equal(local?.buffer.equals(Buffer.from('png-bytes')), true)
    payload.fields.产品图片 = []
    Object.assign(payload.fields, { CAD图: [{ asset_id: assetId, name: 'cad.png' }] })
    assert.equal((await readLocalQuoteAsset(pool, config, quoteId, assetId))?.buffer.equals(Buffer.from('png-bytes')), true)
    assert.equal(await readLocalQuoteAsset(pool, config, quoteId, 'unrelated-asset'), null)
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})

test('normalizes malformed quote image metadata before asset reads', () => {
  const images = Array.from({ length: 401 }, (_, index) => ({ asset_id: `asset-${index}` }))
  assert.equal(normalizeQuoteImageMetadata([null, 'bad', ...images]).length, 398)
  assert.equal(normalizeQuoteImageMetadata([null, 'bad', ...images])[0]?.asset_id, 'asset-0')
})

test('preserves local asset IDs when Feishu refreshes image tokens', () => {
  assert.deepEqual(mergeImages(
    [{ asset_id: 'asset-local', name: '旧图片', file_token: 'old-token' }],
    [{ name: '新图片', file_token: 'new-token' }],
  ), [{ asset_id: 'asset-local', name: '新图片', file_token: 'new-token' }])
})

test('applies uploaded image tokens onto the latest local images', () => {
  assert.deepEqual(applyUploadedImageTokens(
    [{ asset_id: 'asset-1', name: '产品图' }, { asset_id: 'asset-2', file_token: 'keep-me' }],
    [{ asset_id: 'asset-1', file_token: 'new-token' }, { asset_id: 'stale-asset', file_token: 'stale-token' }],
  ), [
    { asset_id: 'asset-1', name: '产品图', file_token: 'new-token' },
    { asset_id: 'asset-2', file_token: 'keep-me' },
  ])
})

test('treats an empty quoter array as unassigned', () => {
  assert.equal(hasQuoteQuoter([]), false)
  assert.equal(hasQuoteQuoter(null), false)
  assert.equal(hasQuoteQuoter([{ id: 'on-quoter', name: '黄晓玲', id_type: 'union_id' }]), true)
})

test('keeps local product images while pending or when local assets still lack tokens', () => {
  assert.equal(shouldKeepLocalProductImages('pending', [{ file_token: 'old-token' }]), true)
  assert.equal(shouldKeepLocalProductImages('synced', [{ asset_id: 'new-asset', name: 'new.png' }]), true)
  assert.equal(shouldKeepLocalProductImages('synced', [{ asset_id: 'local-1', file_token: 'token-1' }]), false)
  assert.equal(shouldKeepLocalProductImages('synced', [{ file_token: 'token-1' }]), false)
})

test('maps approval people to union-id person fields', () => {
  assert.deepEqual(quoteApprovalSyncFields({
    action: 'quote.submit_review',
    actor_union_id: 'on-sales',
    owner_union_id: 'on-sales',
    owner_default_quoter_union_id: 'on-default-quoter',
    after_value: { targetUnionId: 'on-quoter' },
    quote_payload: { fields: { 业务员: [{ id: 'on-sales' }] } },
  }), {
    审批发起人: [{ id: 'on-sales' }],
    审批接收人: [{ id: 'on-quoter' }],
  })
  assert.deepEqual(quoteApprovalSyncFields({
    action: 'quote.approve',
    actor_union_id: 'on-quoter',
    owner_union_id: 'on-sales',
    owner_default_quoter_union_id: 'on-default-quoter',
    after_value: { status: 'approved' },
    quote_payload: { fields: { 业务员: [{ id: 'on-sales' }] } },
  }), {
    审批发起人: [{ id: 'on-quoter' }],
    审批接收人: [{ id: 'on-sales' }],
  })
})

test('ignores malformed or open-id-only person fields', () => {
  assert.equal(personUnionId([{ union_id: 123, id: { value: 'not-an-id' } }]), null)
  assert.equal(personUnionId([{ open_id: 'ou_external' }]), null)
  assert.equal(personUnionId([{ id: 'on-sales', id_type: 'open_id' }]), null)
  assert.equal(personUnionId([{ id: 'ou_945622c54c0cc891becc6a8d1160264b', name: '黄彬琳' }]), null)
  assert.equal(personUnionId({ users: [{ id: 'on_sales', name: '黄彬琳' }] }), 'on_sales')
  assert.equal(personUnionId('{"users":[{"id":"on_sales","name":"黄彬琳"}]}'), 'on_sales')
  assert.equal(personUnionId('[{"id":"on_sales","id_type":"union_id","name":"黄彬琳"}]'), 'on_sales')
  assert.equal(personUnionId('[{"id":"ou_945622c54c0cc891becc6a8d1160264b","name":"黄彬琳"}]'), null)
  assert.match(personUnionIdSql('业务员'), /LIKE 'ou_%'/)
  assert.match(personUnionIdSql('报价员', 'pq'), /pq\.payload/)
  assert.equal(personName('{"users":[{"id":"on_sales","name":"黄彬琳"}]}'), '黄彬琳')
  const localSalesperson = [{ id: 'on_sales', name: '黄彬琳' }]
  const feishuOpenId = [{ id: 'ou_945622c54c0cc891becc6a8d1160264b', name: '黄彬琳' }]
  assert.equal(preferPersonWithUnionId(feishuOpenId, localSalesperson), localSalesperson)
  assert.equal(personUnionId(preferPersonWithUnionId([{ id: 'on_other', id_type: 'union_id' }], localSalesperson)), 'on_other')
  assert.equal(personName({ users: [{ id: 'on_sales', name: '黄彬琳' }] }), '黄彬琳')
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: null,
    status: 'quote_review',
    updated_at: new Date('2026-08-27T00:00:00.000Z'),
    created_at: new Date('2026-08-26T00:00:00.000Z'),
    review_submitted_at: null,
    submit_review_at: new Date('2026-08-27T01:00:00.000Z'),
    urgent_at: new Date('2026-08-27T02:00:00.000Z'),
    returned_at: new Date('2026-08-28T03:00:00.000Z'),
    submitted_by_name: '业务员甲',
    submitted_by_union_id: 'on_sales',
    submitted_by_avatar_url: '/sales.png',
    approved_by_name: '报价员乙',
    approved_by_union_id: 'on_quoter',
    approved_by_avatar_url: '/quoter.png',
    returned_by_name: '报价员乙',
    returned_by_union_id: 'on_quoter',
    returned_by_avatar_url: '/quoter.png',
    payload: { fields: { 业务员: [{ open_id: 'ou_external' }], 报价员: [{ id: 123 }] } },
  })
  assert.equal(quote.salesperson, null)
  assert.equal(quote.quoterUnionId, null)
  assert.deepEqual(quote.submittedAt, new Date('2026-08-26T00:00:00.000Z'))
  assert.deepEqual(quote.reviewSubmittedAt, new Date('2026-08-27T01:00:00.000Z'))
  const fromPayload = quoteRowFromDb({
    id: 'local-quote-payload-submit',
    feishu_record_id: null,
    status: 'approved',
    updated_at: new Date('2026-09-03T00:00:00.000Z'),
    created_at: new Date('2026-09-01T00:00:00.000Z'),
    review_submitted_at: null,
    submit_review_at: null,
    payload: { fields: { 业务提交时间: '2026-09-02T04:00:00.000Z' } },
  })
  assert.equal(fromPayload.reviewSubmittedAt, '2026-09-02T04:00:00.000Z')
  assert.equal(quote.urgentAt, '2026-08-27T02:00:00.000Z')
  assert.deepEqual(quote.returnedAt, new Date('2026-08-28T03:00:00.000Z'))
  assert.equal(quote.submittedByName, '业务员甲')
  assert.equal(quote.submittedByUnionId, 'on_sales')
  assert.equal(quote.submittedByAvatarUrl, '/sales.png')
  assert.equal(quote.approvedByName, '报价员乙')
  assert.equal(quote.approvedByUnionId, 'on_quoter')
  assert.equal(quote.approvedByAvatarUrl, '/quoter.png')
  assert.equal(quote.returnedByName, '报价员乙')
  assert.equal(quote.returnedByUnionId, 'on_quoter')
  assert.equal(quote.returnedByAvatarUrl, '/quoter.png')
})

test('maps 旧系统ID onto quote rows with a clickable old-system URL', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'recvNew1',
    status: 'quote_review',
    updated_at: new Date('2026-09-21T00:00:00.000Z'),
    payload: { fields: { 旧系统ID: 'recvvsqAVdHMOw', 旧报价明细: '{"items":[]}' } },
  })
  assert.equal(quote.legacySystemId, 'recvvsqAVdHMOw')
  assert.equal(quote.legacyQuoteUrl, 'https://www.u622068.nyat.app:43428/?recordId=recvvsqAVdHMOw')
  const ordinary = quoteRowFromDb({
    id: 'local-quote-2',
    feishu_record_id: 'recvNew2',
    status: 'business_confirmation',
    updated_at: new Date('2026-09-21T00:00:00.000Z'),
    payload: { fields: { 材质: 'S925' } },
  })
  assert.equal(ordinary.legacySystemId, null)
  assert.equal(ordinary.legacyQuoteUrl, null)
})

test('backfills a missing target with the assigned or default quoter', () => {
  assert.deepEqual(quoteApprovalSyncFields({
    action: 'quote.submit_review',
    actor_union_id: 'on-sales',
    owner_union_id: 'on-sales',
    owner_default_quoter_union_id: 'on-default-quoter',
    after_value: { status: 'quote_review' },
    quote_payload: { fields: {} },
  }), {
    审批发起人: [{ id: 'on-sales' }],
    审批接收人: [{ id: 'on-default-quoter' }],
  })
})

test('product field writeback reads the latest assigned quoter under the record lock', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token', expire: 7200 }), { status: 200 })
    }
    if (url.includes('/records/rec-copy') && init?.method === 'PUT') {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-copy' } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }) as typeof fetch
  const stalePayload = { fields: { 产品描述: '铜套链', 材质: '铜', 款式: '套链（链条+吊坠）' } }
  const latestPayload = {
    fields: {
      ...stalePayload.fields,
      报价员: [{ id: 'on-quoter', name: '黄晓玲', id_type: 'union_id' }],
      业务状态: '报价审核',
    },
  }
  let writtenPayload: { fields?: { 报价员?: unknown; 产品描述?: string } } | undefined
  const client = {
    async query(sql: string, values?: unknown[]) {
      if (sql.includes('FOR UPDATE')) return { rows: [{ payload: latestPayload, version: 5, feishu_record_id: 'rec-copy' }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id, payload, version')) return {
        rows: [{ payload: latestPayload, version: 5, feishu_record_id: 'rec-copy' }], rowCount: 1,
      }
      if (sql.includes('AS pending')) return { rows: [{ pending: false }], rowCount: 1 }
      if (sql.includes('UPDATE quotes SET payload')) {
        writtenPayload = values?.[1] as typeof writtenPayload
        return { rows: [], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT feishu_record_id')) {
        return { rows: [{ feishu_record_id: 'rec-copy', payload: stalePayload, version: 3 }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    connect: async () => client,
  }
  const config = loadConfig({
    NODE_ENV: 'test',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
    FEISHU_QUOTE_BASE_TOKEN: 'base-token',
    FEISHU_QUOTE_TABLE_ID: 'table-id',
  })
  try {
    await updateLocalQuoteFieldsInFeishu(pool as never, config, 'quote-copy')
    assert.deepEqual(writtenPayload?.fields?.报价员, latestPayload.fields.报价员)
    assert.equal(writtenPayload?.fields?.产品描述, '铜套链')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('includes the assigned quoter when syncing quote status to Feishu', () => {
  const quoter = [{ id: 'on-quoter', name: '报价员', id_type: 'union_id' }]
  assert.deepEqual(quoteStatusSyncFields({
    status: 'quote_review',
    version: 2,
    payload: { fields: { 报价员: quoter } },
  }, 'quote-1'), {
    业务状态: '报价审核',
    报价ID: 'quote-1',
    本地版本: 2,
    报价员: quoter,
  })
})

test('does not clear a missing quoter and backfills the return marker during status sync', () => {
  assert.deepEqual(quoteStatusSyncFields({ status: 'returned', version: 3, payload: { fields: {} } }, 'quote-2'), {
    业务状态: '退回业务',
    报价ID: 'quote-2',
    本地版本: 3,
    退回标记: '退回业务',
  })
})

test('preserves the historical return marker during status sync', () => {
  assert.deepEqual(quoteStatusSyncFields({ status: 'quote_review', version: 4, payload: { fields: { 退回标记: '退回业务' } } }, 'quote-3'), {
    业务状态: '报价审核', 报价ID: 'quote-3', 本地版本: 4, 退回标记: '退回业务',
  })
})

test('writes a return marker when syncing a returned quote', () => {
  assert.equal(quoteStatusSyncFields({ status: 'returned', version: 5, payload: { fields: {} } }, 'quote-4').退回标记, '退回业务')
})

test('keeps a historical return marker after resubmission', () => {
  assert.equal(quoteStatusSyncFields({ status: 'quote_review', version: 6, payload: { fields: { 退回标记: '退回业务' } } }, 'quote-5').退回标记, '退回业务')
})

test('cleans uploaded files when local quote transaction fails', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-'))
  const queries: string[] = []
  const client = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('INSERT INTO quotes')) throw new Error('simulated_db_failure')
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir })

  try {
    await assert.rejects(
      createLocalQuotes(pool, config, [{
        description: 'description',
        material: 'S925',
        style: '项链',
        customer: '客户A',
        images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
      }]),
      /simulated_db_failure/,
    )
    const entries = await fs.readdir(dataDir, { recursive: true, withFileTypes: true })
    assert.deepEqual(entries.filter((entry) => !entry.isDirectory()), [])
    assert.ok(queries.includes('ROLLBACK'))
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})

test('reuses an idempotent quote creation result without inserting duplicates', async () => {
  const queries: string[] = []
  const existingIds = ['quote-existing-1', 'quote-existing-2']
  const client = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('INSERT INTO quote_creation_requests')) {
        return { rows: [{ owner_union_id: 'on-sales', request_fingerprint: 'fingerprint-1', quote_ids: existingIds }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-idempotency-')) })
  try {
    const result = await createLocalQuotes(pool, config, [{
      description: 'description', material: 'S925', style: '项链', customer: '客户A',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
    }], { userId: 'user-1', unionId: 'on-sales', name: '销售' }, { key: 'request-1', fingerprint: 'fingerprint-1' })
    assert.deepEqual(result, existingIds)
    assert.ok(queries.includes('COMMIT'))
    assert.equal(queries.some((sql) => sql.includes('INSERT INTO quotes')), false)
  } finally {
    await fs.rm(config.BUSINESS_DATA_DIR, { recursive: true, force: true })
  }
})

test('rejects idempotency key reuse by another request or user', async () => {
  const queries: string[] = []
  const client = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('INSERT INTO quote_creation_requests')) return { rows: [], rowCount: 0 }
      if (sql.includes('SELECT owner_union_id')) return { rows: [{ owner_union_id: 'on-sales', request_fingerprint: 'different', quote_ids: [] }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  const config = loadConfig({ NODE_ENV: 'test' })
  await assert.rejects(
    createLocalQuotes(pool, config, [{
      description: 'description', material: 'S925', style: '项链', customer: '客户A',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
    }], { userId: 'user-1', unionId: 'on-sales', name: '销售' }, { key: 'request-1', fingerprint: 'fingerprint-1' }),
    /quote_creation_idempotency_key_reused/,
  )
  assert.ok(queries.includes('ROLLBACK'))
})

test('does not duplicate a request whose idempotency claim is still incomplete', async () => {
  const client = {
    query: async (sql: string) => {
      if (sql.includes('INSERT INTO quote_creation_requests')) return { rows: [], rowCount: 0 }
      if (sql.includes('SELECT owner_union_id')) return { rows: [{ owner_union_id: 'on-sales', request_fingerprint: 'fingerprint-1', quote_ids: [] }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  const config = loadConfig({ NODE_ENV: 'test' })
  await assert.rejects(
    createLocalQuotes(pool, config, [{
      description: 'description', material: 'S925', style: '项链', customer: '客户A',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
    }], { userId: 'user-1', unionId: 'on-sales', name: '销售' }, { key: 'request-1', fingerprint: 'fingerprint-1' }),
    /quote_creation_idempotency_in_progress/,
  )
})

test('marks a newly created local quote as 识别中 before Feishu recognition returns', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-recognition-'))
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  try {
    await createLocalQuotes(pool, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir }), [{
      description: 'description',
      material: 'S925',
      style: '项链',
      customer: '客户A',
      sku: 'GZR-1',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
    }], { userId: 'user-1', unionId: 'on-sales', name: '销售' })
    const inserted = captured.find((item) => item.sql.includes('INSERT INTO quotes'))
    const payload = inserted?.params?.[2] as { fields?: { 识别状态?: string; 识别开始时间?: string; 触发识别?: boolean; SKU?: string; 业务状态?: string } }
    assert.equal(payload?.fields?.识别状态, '识别中')
    assert.equal(payload?.fields?.识别开始时间, undefined)
    assert.equal(payload?.fields?.触发识别, true)
    assert.equal(payload?.fields?.SKU, 'GZR-1')
    assert.equal(payload?.fields?.业务状态, '业务确认')
    assert.equal(inserted?.sql.includes('upload_batch_id'), true)
    assert.match(String(inserted?.params?.[3] ?? ''), /^[0-9a-f-]{36}$/i)
    assert.equal(inserted?.params?.[4], 1)
    assert.equal(captured.some((item) => item.sql.includes('INSERT INTO quote_save_records') && item.params?.[3] === 'quote.create.save'), true)
    assert.equal(captured.some((item) => item.sql.includes("'feishu.quote.create'")), true)
    assert.equal(captured.some((item) => item.sql.includes("'feishu.quote.save-record'")), false)
    assert.equal(captured.some((item) => item.sql.includes('INSERT INTO notifications')), false)
    assert.equal(captured.some((item) => item.sql.includes('feishu.notification')), false)
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})

test('skips AI recognition when a gold 素链 SKU matches 上架款K金素链', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-catalog-'))
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      if (sql.includes("payload #>> '{fields,SKU}'")) {
        return {
          rows: [{
            business_id: 'KGSL-0001',
            payload: { fields: { SKU: 'FC01-G-0.7-16', 确认工费: 30, 预估金重: 0.5, 损耗: 1.03, '补口费/克': 5.4 } },
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  try {
    await createLocalQuotes(pool, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir }), [{
      description: '素链',
      material: '18K',
      style: '素链-项链',
      customer: '客户A',
      sku: 'fc01-g-0.7-16',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
    }], { userId: 'user-1', unionId: 'on-sales', name: '销售' })
    const inserted = captured.find((item) => item.sql.includes('INSERT INTO quotes'))
    const payload = inserted?.params?.[2] as { fields?: Record<string, unknown> }
    assert.equal(payload?.fields?.触发识别, false)
    assert.equal(payload?.fields?.业务状态, '业务确认')
    assert.equal(payload?.fields?.识别状态, undefined)
    assert.equal(payload?.fields?.跳过确认工费, true)
    assert.equal(payload?.fields?.倒模重量, '0.5')
    assert.equal(JSON.parse(String(payload?.fields?.识别结果)).倒模重量, '0.5')
    assert.equal(JSON.parse(String(payload?.fields?.识别结果)).品质要求, '高品质')
    const snapshot = payload?.fields?.上架款K金素链 as { businessId?: string; sku?: string; 预估金重?: number }
    assert.equal(snapshot?.businessId, 'KGSL-0001')
    assert.equal(snapshot?.sku, 'FC01-G-0.7-16')
    assert.equal(snapshot?.预估金重, 0.5)
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})

test('keeps AI recognition when a 素链 SKU is missing from 上架款K金素链', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-catalog-miss-'))
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  try {
    await createLocalQuotes(pool, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir }), [{
      description: '素链',
      material: '18K',
      style: '素链-手链',
      customer: '客户A',
      sku: 'UNKNOWN-SKU',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer() }],
    }], { userId: 'user-1', unionId: 'on-sales', name: '销售' })
    const inserted = captured.find((item) => item.sql.includes('INSERT INTO quotes'))
    const payload = inserted?.params?.[2] as { fields?: { 识别状态?: string; 触发识别?: boolean } }
    assert.equal(payload?.fields?.识别状态, '识别中')
    assert.equal(payload?.fields?.触发识别, true)
    assert.equal(captured.some((item) => item.sql.includes("payload #>> '{fields,SKU}'")), true)
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})

test('writes one upload batch id and confirmation-queue sequence for a multi-product submit', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-quote-upload-queue-'))
  const captured: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params })
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client } as never
  const product = (description: string) => ({
    description,
    material: 'S925',
    style: '配件',
    customer: '客户A',
    images: [{ filename: 'item.png', mimetype: 'image/png', buffer: testImageBuffer(description) }],
  })
  try {
    await createLocalQuotes(pool, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: dataDir }), [
      product('第一款'),
      product('第二款'),
      product('第三款'),
    ], { userId: 'user-1', unionId: 'on-sales', name: '销售' })
    const inserted = captured.filter((item) => item.sql.includes('INSERT INTO quotes'))
    assert.equal(inserted.length, 3)
    const batchIds = inserted.map((item) => item.params?.[3])
    const seqs = inserted.map((item) => item.params?.[4])
    assert.equal(new Set(batchIds).size, 1)
    assert.match(String(batchIds[0] ?? ''), /^[0-9a-f-]{36}$/i)
    assert.deepEqual(seqs, [1, 2, 3])
    assert.deepEqual(inserted.map((item) => (item.params?.[2] as { fields?: { 产品描述?: string } }).fields?.产品描述), ['第一款', '第二款', '第三款'])
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})

test('rejects malformed products and image objects before opening a database connection', async () => {
  const config = loadConfig({ NODE_ENV: 'test' })
  const pool = { connect: async () => { throw new Error('database_should_not_be_used') } } as never

  await assert.rejects(
    createLocalQuotes(pool, config, [null as never]),
    /invalid_products/,
  )
  await assert.rejects(
    createLocalQuotes(pool, config, [{
      description: 'description',
      material: 'S925',
      style: '项链',
      customer: '客户A',
      images: [{ filename: 'item.png', mimetype: 'image/png', buffer: new Uint8Array([1]) } as never],
    }]),
    /product_image_invalid/,
  )
  await assert.rejects(
    createLocalQuotes(pool, config, [{
      description: 'description',
      material: 'S925',
      style: '项链',
      customer: '客户A',
      images: [{ filename: 'image3.jpeg', mimetype: 'image/jpeg', buffer: ONE_BY_ONE_PNG }],
    }]),
    /image_too_small/,
  )
})

test('returns every product image for quote details', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'business_confirmation',
    updated_at: new Date('2026-08-26T00:00:00.000Z'),
    payload: {
      fields: {
        产品图片: [
          { asset_id: 'local-image', name: '本地图片.png' },
          { file_token: 'feishu-image', name: '飞书图片.png' },
        ],
      },
    },
  })

  assert.deepEqual(quote.images, [
    { url: '/api/quotes/local-quote/images/local-image', name: '本地图片.png', id: 'asset:local-image' },
    { url: '/api/quotes/rec-quote/images/feishu-image', name: '飞书图片.png', id: 'token:feishu-image' },
  ])
  assert.equal(quote.image, quote.images[0]?.url)
})

test('bounds malformed nested fields and oversized product image lists', () => {
  let nested: unknown = 'deep value'
  for (let index = 0; index < 12; index += 1) nested = { text: nested }
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'business_confirmation',
    updated_at: new Date('2026-08-27T00:00:00.000Z'),
    payload: {
      fields: {
        客户名称: nested,
        产品图片: Array.from({ length: 401 }, (_, index) => ({ asset_id: `asset-${index}` })),
      },
    },
  })

  assert.equal(quote.customer, '未填写')
  assert.equal(quote.images.length, 400)
  assert.equal(quote.images.at(-1)?.url, '/api/quotes/local-quote/images/asset-399')
})

test('returns an assigned quoter when the quote payload contains one', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-08-27T00:00:00.000Z'),
    payload: { fields: { 报价员: [{ id: 'on-quoter', name: '报价员', id_type: 'union_id' }] } },
  })

  assert.equal(quote.quoter, '报价员')
  assert.equal(quote.quoterUnionId, 'on-quoter')
})

test('maps list calculation fields from the stored calculation snapshot', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-09-03T00:00:00.000Z'),
    payload: { fields: {} },
    calculation_inputs: {
      breakdown: {},
      inputs: {
        material: '10K',
        fields: { 材质: '10K', 款式: '套链（链条+吊坠）', 半成品重量: '1.25', 识别结果: '{"倒模重量":"2g"}' },
        rows: [{ groupKey: '版费', subtotal: '18.5' }],
      },
      subtotal: 0,
      multiplier: 1,
      result: 0,
    },
    calculation_result: '123.45',
  }, true)

  assert.equal(quote.totalWeight, 3.25)
  assert.equal(quote.purchaseCost, '123.45')
  assert.ok('plateFee' in quote)
  assert.equal(quote.plateFee, 18.5)
  assert.deepEqual(quote.designFees, { plateFee: 18.5, drawingFee: null })
  assert.deepEqual(quote.metalPrice, { silverPrice: null, goldPrice: null })
})

test('list uses the latest product weight while keeping the stored pricing amount', () => {
  const quote = quoteRowFromDb({
    id: 'quote-latest-weight', feishu_record_id: 'rec-latest-weight', status: 'approved', updated_at: new Date(),
    payload: { fields: { 材质: '18K', 款式: '手链（链条+吊坠）', 倒模重量: '23.5', 识别结果: '{"倒模重量":"20"}' } },
    calculation_inputs: { breakdown: {}, inputs: { material: '18K', fields: { 材质: '18K', 款式: '手链（链条+吊坠）', 倒模重量: '20' }, rows: [] }, subtotal: 100, multiplier: 1, result: 100 },
    calculation_result: '100',
  })
  assert.equal(quote.totalWeight, 23.5)
  assert.equal(quote.castingWeight, '23.5')
  assert.equal(quote.purchaseCost, '100.00')
})

test('maps list plate fee from catalog unit price when subtotal is blank', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'recvvbXH2pHSgo',
    status: 'quote_review',
    updated_at: new Date('2026-09-15T02:32:30.000Z'),
    payload: { fields: { 材质: 'S925', 款式: '耳圈', 版费: 0 } },
    calculation_inputs: {
      breakdown: { 版费: 250 },
      inputs: {
        material: 'S925',
        fields: { 材质: 'S925', 款式: '耳圈', 版费: 0 },
        rows: [{ groupKey: '版费', unitPrice: '250', quantity: '1', subtotal: '' }],
      },
      subtotal: 36.07,
      multiplier: 1.04,
      result: 36.07,
    },
    calculation_result: '36.07',
  }, true)

  assert.equal(quote.plateFee, 250)
  assert.deepEqual(quote.designFees, { plateFee: 250, drawingFee: null })
})

test('maps list plate fee from catalog snapshot when row amounts are blank', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-09-15T02:32:30.000Z'),
    payload: { fields: { 版费: 0 } },
    calculation_inputs: {
      breakdown: { 版费: 250 },
      inputs: {
        material: 'S925',
        fields: { 材质: 'S925', 款式: '耳圈' },
        rows: [{
          groupKey: '版费明细',
          unitPrice: '',
          quantity: '1',
          subtotal: '',
          referenceSnapshot: { fields: { '版费(CNY)': 250, '规格(g&pcs)': '倒模重量0(含)-4(含)石头数量0(含)-30不含' } },
        }],
      },
      subtotal: 0,
      multiplier: 1,
      result: 0,
    },
  }, true)

  assert.equal(quote.plateFee, 250)
  assert.deepEqual(quote.designFees, { plateFee: 250, drawingFee: null })
})

test('does not treat a plate-fee id as the list design-fee amount', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-09-15T02:32:30.000Z'),
    payload: { fields: { 版费: 'BF-0008' } },
  }, true)

  assert.equal(quote.plateFee, null)
  assert.deepEqual(quote.designFees, { plateFee: null, drawingFee: null })
})

test('uses non-zero normalized procurement cost when stored result is stale zero', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-09-03T00:00:00.000Z'),
    payload: { fields: {} },
    calculation_inputs: {
      breakdown: { 胚底费: 95 },
      inputs: {
        material: '10K',
        fields: { 材质: '10K', 款式: '套链（链条+吊坠）' },
        rows: [{ groupKey: '胚底费', subtotal: '95' }],
      },
      subtotal: 0,
      multiplier: 1,
      result: 0,
    },
    calculation_result: '0.00',
  })

  assert.equal(quote.purchaseCost, '98.80')
})

test('adds casting weight to semi-finished weight derived from calculation rows', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-09-03T00:00:00.000Z'),
    payload: { fields: {} },
    calculation_inputs: {
      breakdown: {},
      inputs: {
        material: '10K',
        fields: { 材质: '10K', 款式: '套链（链条+吊坠）', 识别结果: '{"倒模重量":"5g"}' },
        rows: [
          { groupKey: '链条明细', fieldValues: { unitWeight: '0.03', length: '5' } },
          { groupKey: '配件明细', fieldValues: { unitWeight: '0.01755', quantity: '1' } },
        ],
      },
      subtotal: 0,
      multiplier: 1,
      result: 0,
    },
    calculation_result: '0.00',
  })

  assert.equal(quote.totalWeight, 5.17)
})

test('catalog gold plain-chain list weight ignores leftover AI chain rows', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'reczz28L8c6iaqf3',
    status: 'approved',
    updated_at: new Date('2026-10-09T02:52:29.000Z'),
    payload: {
      fields: {
        材质: '14K',
        款式: '素链-项链',
        倒模重量: '0.62',
        半成品重量: '0.67',
        跳过确认工费: true,
        上架款K金素链: {
          businessId: 'KGSL-0087',
          sku: 'GC02-G-1.0-18',
          确认工费: 27,
          电镀费: 0,
          预估金重: 0.62,
          损耗: 1.0085,
          '补口费/克': 5.4,
        },
      },
    },
    calculation_inputs: {
      breakdown: {},
      inputs: {
        material: '14K',
        fields: {
          材质: '14K',
          款式: '素链-项链',
          倒模重量: '0.62',
          半成品重量: '',
          跳过确认工费: true,
          上架款K金素链: {
            businessId: 'KGSL-0087',
            sku: 'GC02-G-1.0-18',
            确认工费: 27,
            电镀费: 0,
            预估金重: 0.62,
            损耗: 1.0085,
            '补口费/克': 5.4,
          },
        },
        rows: [
          { groupKey: '链条明细', fieldValues: { unit: 'inch', length: '18', unitWeight: '0.029' } },
          { groupKey: '配件明细', fieldValues: { unitWeight: '0.150', quantity: '1' } },
        ],
      },
      subtotal: 0,
      multiplier: 1,
      result: 376.76,
    },
    calculation_result: '376.76',
  })

  assert.equal(quote.totalWeight, 0.62)
})

test('keeps explicit zero semi-finished weight and adds casting weight', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'quote_review',
    updated_at: new Date('2026-09-03T00:00:00.000Z'),
    payload: { fields: { 材质: 'S925', 款式: '石位链-手链', 倒模重量: '9.2', 半成品重量: '0', 银价: '16' } },
    calculation_inputs: {
      breakdown: {},
      inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '石位链-手链', 倒模重量: '9.2', 半成品重量: '0', 银价: '16' }, rows: [] },
      subtotal: 0,
      multiplier: 1,
      result: 0,
    },
  }, true)

  assert.equal(quote.totalWeight, 9.2)
  assert.ok('metalPrice' in quote)
  assert.equal(quote.metalPrice?.silverPrice, 16)
})

test('normalizes Base millisecond-string recognition timestamps', () => {
  const quote = quoteRowFromDb({
    id: 'local-quote',
    feishu_record_id: 'rec-quote',
    status: 'business_confirmation',
    updated_at: new Date('2026-08-27T01:32:53.000Z'),
    payload: {
      fields: {
        识别状态: '识别成功',
        识别开始时间: '1787794383314',
        识别完成时间: '1787794510181',
      },
    },
    recognition_viewed_at: new Date('2026-08-27T01:36:00.000Z'),
  })

  assert.equal(quote.recognitionStatus, '识别成功')
  assert.equal(quote.recognitionStartedAt, '2026-08-27T01:33:03.314Z')
  assert.equal(quote.recognitionCompletedAt, '2026-08-27T01:35:10.181Z')
  assert.equal(quote.recognitionViewedAt, '2026-08-27T01:36:00.000Z')
})

test('queues recognition success notification only on a status transition', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-store-inbound-sync.ts', import.meta.url), 'utf8'))
  assert.match(source, /previousRecognitionStatus !== '识别成功'[\s\S]*incomingRecognitionStatus === '识别成功'/)
  assert.doesNotMatch(source, /!isLegacyImportedQuote\(fields\)/)
  assert.match(source, /feishu\.notification\.quote\.recognition_success/)
  assert.match(source, /quote\.recognition_success:/)
})
