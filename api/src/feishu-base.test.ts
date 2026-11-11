import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  createBitableRecord,
  createQuoteRecord,
  deleteBitableRecord,
  deleteQuoteRecord,
  downloadQuoteImage,
  feishuMediaDownloadPaths,
  findBitableRecordByField,
  isFeishuMediaFrequencyLimit,
  findQuoteRecordByLocalId,
  getBitableRecord,
  getQuoteRecord,
  parseBaseRecord,
  updateBitableRecord,
  updateQuoteRecord,
  uploadBitableFile,
} from './feishu-base.js'

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
    FEISHU_QUOTE_BASE_TOKEN: 'base-token',
    FEISHU_QUOTE_TABLE_ID: 'table-id',
  })
}

function recordResponse(recordId: string, fields: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ code: 0, data: { record: { record_id: recordId, fields } } }), { status: 200 })
}

async function withFeishuFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  run: (urls: string[]) => Promise<void>,
) {
  const originalFetch = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    urls.push(url)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    }
    return await handler(url, init)
  }) as typeof fetch
  try {
    await run(urls)
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('normalizes valid Base records and malformed fields', () => {
  assert.deepEqual(parseBaseRecord({ record_id: 'rec-1', fields: { 材质: 'S925' } }), { record_id: 'rec-1', fields: { 材质: 'S925' } })
  assert.deepEqual(parseBaseRecord({ record_id: 'rec-2', fields: [] }), { record_id: 'rec-2', fields: {} })
})

test('rejects malformed Base records before business code uses them', () => {
  assert.equal(parseBaseRecord(null), null)
  assert.equal(parseBaseRecord({ record_id: '' }), null)
  assert.equal(parseBaseRecord({ record_id: 123 }), null)
  assert.deepEqual(parseBaseRecord({ record_id: 'rec-3' }), { record_id: 'rec-3', fields: {} })
})

test('rejects oversized or deeply nested Base field payloads', () => {
  let nested: unknown = 'x'
  for (let index = 0; index < 14; index += 1) nested = { value: nested }
  assert.equal(parseBaseRecord({ record_id: 'rec-too-many-fields', fields: Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`field-${index}`, index])) }), null)
  assert.equal(parseBaseRecord({ record_id: 'rec-too-deep', fields: nested }), null)
  assert.equal(parseBaseRecord({ record_id: 'rec-too-large', fields: { 识别结果: 'x'.repeat(256_001) } }), null)
})

test('keeps bounded nested Base fields and attachments intact', () => {
  const parsed = parseBaseRecord({
    record_id: 'rec-valid-nested',
    fields: { 产品图片: [{ file_token: 'file-1', name: 'image.jpg' }], 识别结果: JSON.stringify({ items: [{ name: '吊坠' }] }) },
  })
  assert.deepEqual(parsed?.fields, { 产品图片: [{ file_token: 'file-1', name: 'image.jpg' }], 识别结果: '{"items":[{"name":"吊坠"}]}' })
})

test('downloads bitable extras only from the media API and falls back to files without extra', () => {
  assert.deepEqual(feishuMediaDownloadPaths('tok/1', 'extra+value'), ['/drive/v1/medias/tok%2F1/download?extra=extra%2Bvalue'])
  assert.deepEqual(feishuMediaDownloadPaths('tok/1'), ['/drive/v1/medias/tok%2F1/download', '/drive/v1/files/tok%2F1/download'])
})

test('detects Feishu media frequency-limit errors', () => {
  assert.equal(isFeishuMediaFrequencyLimit(400, { code: 99991400, msg: 'request trigger frequency limit' }), true)
  assert.equal(isFeishuMediaFrequencyLimit(400, { code: 1061002 }), false)
  assert.equal(isFeishuMediaFrequencyLimit(403, { code: 99991400 }), false)
})

test('retries media download after Feishu frequency limit and does not hit files', async () => {
  let mediaCalls = 0
  await withFeishuFetch((url) => {
    if (url.includes('/drive/v1/medias/')) {
      mediaCalls += 1
      if (mediaCalls === 1) {
        return new Response(JSON.stringify({ code: 99991400, msg: 'request trigger frequency limit' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(Buffer.from('png'), { status: 200, headers: { 'content-type': 'image/png' } })
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }, async (urls) => {
    const response = await downloadQuoteImage(testConfig(), 'tok-1')
    assert.equal(response.status, 200)
    assert.equal(mediaCalls, 2)
    assert.equal(urls.some((url) => url.includes('/drive/v1/files/')), false)
  })
})

test('limits concurrent media downloads during thumbnail bursts', async () => {
  let active = 0
  let peak = 0
  await withFeishuFetch(async (url) => {
    if (!url.includes('/drive/v1/medias/')) throw new Error(`unexpected_feishu_request:${url}`)
    active += 1
    peak = Math.max(peak, active)
    await new Promise((resolve) => setTimeout(resolve, 10))
    active -= 1
    return new Response(Buffer.from('png'), { status: 200, headers: { 'content-type': 'image/png' } })
  }, async () => {
    await Promise.all(Array.from({ length: 8 }, (_, index) => downloadQuoteImage(testConfig(), `tok-${index}`)))
  })
  assert.equal(peak, 4)
})

test('createQuoteRecord writes 触发识别 true by default and false when copying', async () => {
  const config = testConfig()
  const bodies: Array<Record<string, unknown>> = []
  await withFeishuFetch((url, init) => {
    if (url.includes('/records') && init?.method === 'POST') {
      bodies.push(JSON.parse(String(init.body)))
      return recordResponse(`rec-${bodies.length}`)
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }, async () => {
    await createQuoteRecord(config, { description: 'd', material: 'S925', style: '戒指', customer: '客户', images: [] }, 'quote-1')
    await createQuoteRecord(config, { description: 'd', material: 'S925', style: '戒指', customer: '客户', images: [], triggerRecognition: false }, 'quote-2')
    await createQuoteRecord(config, {
      description: 'd', material: 'S925', style: '戒指', customer: '客户', images: [], triggerRecognition: false,
      legacySystemId: 'recOld1', legacyQuoteDetails: '{"items":[]}',
      extraFields: {
        识别结果: '{"规格":"1"}',
        识别状态: '识别成功',
        业务状态: '报价审核',
        报价员: [{ id: 'on_quoter', name: '报价员' }],
      },
    }, 'quote-3')
  })
  const fieldsOf = (index: number) => bodies[index]?.fields && typeof bodies[index]?.fields === 'object' ? bodies[index]!.fields as Record<string, unknown> : {}
  assert.equal(fieldsOf(0).触发识别, true)
  assert.equal(fieldsOf(0).旧系统ID, undefined)
  assert.equal(fieldsOf(1).触发识别, false)
  assert.equal(fieldsOf(2).旧系统ID, 'recOld1')
  assert.equal(fieldsOf(2).旧报价明细, '{"items":[]}')
  assert.equal(fieldsOf(2).触发识别, false)
  assert.equal(fieldsOf(2).识别结果, '{"规格":"1"}')
  assert.equal(fieldsOf(2).识别状态, '识别成功')
  assert.equal(fieldsOf(2).业务状态, '报价审核')
  assert.deepEqual(fieldsOf(2).报价员, [{ id: 'on_quoter' }])
  assert.equal(fieldsOf(2).SKU, undefined)
})

test('bitable record APIs always send user_id_type=union_id', async () => {
  const config = testConfig()
  await withFeishuFetch((url) => {
    if (url.includes('/records/batch_get')) return Response.json({ code: 0, data: { records: [{ record_id: 'rec-1', fields: {} }] } })
    if (url.includes('/records/search')) return new Response(JSON.stringify({ code: 0, data: { items: [] } }), { status: 200 })
    if (url.includes('/records')) return recordResponse('rec-1')
    throw new Error(`unexpected_feishu_request:${url}`)
  }, async (urls) => {
    await getQuoteRecord(config, 'rec-1')
    await updateQuoteRecord(config, 'rec-1', { 材质: 'S925' })
    await createQuoteRecord(config, { description: 'd', material: 'S925', style: '戒指', customer: '客户', images: [] }, 'quote-1')
    await deleteQuoteRecord(config, 'rec-1')
    await findQuoteRecordByLocalId(config, 'quote-1')
    await createBitableRecord(config, 'other-base', 'other-table', { 名称: 'x' })
    await updateBitableRecord(config, 'other-base', 'other-table', 'rec-2', { 名称: 'y' })
    await deleteBitableRecord(config, 'other-base', 'other-table', 'rec-2')
    await getBitableRecord(config, 'other-base', 'other-table', 'rec-2')
    await findBitableRecordByField(config, 'other-base', 'other-table', '保存记录ID', 'save-1')
    const recordUrls = urls.filter((url) => url.includes('/bitable/'))
    assert.equal(recordUrls.length >= 9, true)
    for (const url of recordUrls) {
      assert.match(url, /[?&]user_id_type=union_id(?:&|$)/)
      assert.equal(url.includes('open_id'), false)
    }
  })
})

test('media upload does not send user_id_type', async () => {
  const config = testConfig()
  await withFeishuFetch((url) => {
    if (url.includes('/drive/v1/medias/upload_all')) {
      return new Response(JSON.stringify({ code: 0, data: { file_token: 'file-1' } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }, async (urls) => {
    const token = await uploadBitableFile(config, {
      filename: 'a.png',
      mimetype: 'image/png',
      buffer: Buffer.from('png'),
    }, 'base-token')
    assert.equal(token, 'file-1')
    const mediaUrls = urls.filter((url) => url.includes('/medias/upload_all'))
    assert.equal(mediaUrls.length, 1)
    assert.equal(mediaUrls[0]!.includes('user_id_type'), false)
  })
})
