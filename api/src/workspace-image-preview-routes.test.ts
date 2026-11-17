import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { makePng } from '../../shared/test-image-bytes.js'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { buildApp } from './app.js'
import { readLocalQuoteAsset } from './quote-store.js'

const assetId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const quoteId = '11111111-2222-4333-8444-555555555555'
const attachment = { asset_id: assetId, name: '产品图.png' }

test('an already authorized exact quote avoids a second quote lookup without accepting a different quote', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'quote-image-reuse-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await fs.writeFile(path.join(directory, 'image.png'), makePng(12, 8))
  const quote = { id: quoteId, payload: { fields: { 产品图片: [attachment] } } }
  let quoteReads = 0
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM quotes')) { quoteReads += 1; return { rows: [quote], rowCount: 1 } }
    if (sql.includes('FROM file_assets')) return { rows: [{ storage_path: 'image.png', content_type: 'image/png', original_name: '产品图.png' }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  } } as never
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  assert.ok(await readLocalQuoteAsset(pool, config, quoteId, assetId, quote))
  assert.equal(quoteReads, 0, 'the route has already read this exact quote')
  assert.ok(await readLocalQuoteAsset(pool, config, quoteId, assetId, { ...quote, id: 'other-quote' }))
  assert.equal(quoteReads, 1, 'a mismatched known quote cannot replace the actual record lookup')
})

for (const endpoint of ['quotes', 'production-workspace', 'labor-fee-confirmations', 'supplier-contracts']) {
  test(`${endpoint} actual image entry serves previews and keeps authorization before conditional cache responses`, async (t) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), `preview-${endpoint}-`))
    t.after(() => fs.rm(directory, { recursive: true, force: true }))
    const original = makePng(1200, 800)
    await fs.writeFile(path.join(directory, 'image.png'), original)
    let authenticated = true
    let visible = true
    let cleared = false
    let testRecord = false
    let storageReads = 0
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: authenticated ? [{ union_id: 'on_preview_user', name: '预览验收账号', user_id: 'preview-user', acting_as_role: null }] : [] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      const fields = { 产品图片: cleared ? [] : [attachment], 产品图: cleared ? [] : [attachment] }
      const payload = { fields, productImages: cleared ? [] : [attachment], ...(testRecord ? { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID } : {}) }
      if (sql.includes('FROM supplier_contracts')) return { rows: visible ? [{ id: 'contract-preview', production_quote_id: 'pq-preview', fields, feishu_record_id: 'rec-preview' }] : [] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: visible ? [{ id: 'labor-preview', production_quote_id: 'pq-preview', fields, feishu_record_id: 'rec-preview' }] : [] }
      if (sql.includes('FROM production_orders')) return { rows: visible ? [{ payload }] : [] }
      if (sql.includes('FROM quotes')) return { rows: visible ? [{ id: quoteId, status: 'business_confirmation', payload, feishu_record_id: null }] : [], rowCount: visible ? 1 : 0 }
      if (sql.includes('FROM file_assets')) {
        storageReads += 1
        return { rows: [{ storage_path: 'image.png', content_type: 'image/png', original_name: '产品图.png' }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    } } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory, AUTH_SESSION_COOKIE: 'preview_session' }), pool)
    t.after(() => app.close())
    const request = (suffix = '', etag?: string) => app.inject({
      url: `/api/${endpoint}/${quoteId}/images/${assetId}${suffix}`,
      headers: { cookie: 'preview_session=test', ...(etag ? { 'if-none-match': etag } : {}) },
    })
    const sourceResponse = await request()
    assert.equal(sourceResponse.statusCode, 200, sourceResponse.body)
    assert.deepEqual(sourceResponse.rawPayload, original)
    const preview = await request('?preview=thumb')
    assert.equal(preview.statusCode, 200, preview.body)
    assert.equal(preview.headers['content-type'], 'image/webp')
    assert.equal((await sharp(preview.rawPayload).metadata()).width, 256)
    const etag = String(preview.headers.etag)
    assert.equal((await request('?preview=thumb', etag)).statusCode, 304)
    assert.deepEqual((await request()).rawPayload, original)
    const beforeDeny = storageReads
    cleared = true
    assert.equal((await request('?preview=thumb', etag)).statusCode, 404)
    cleared = false
    visible = false
    assert.equal((await request('?preview=thumb', etag)).statusCode, 404)
    visible = true
    authenticated = false
    assert.equal((await request('?preview=thumb', etag)).statusCode, 401)
    authenticated = true
    if (endpoint === 'quotes') {
      testRecord = true
      assert.equal((await request('?preview=thumb', etag)).statusCode, 404)
    }
    assert.equal(storageReads, beforeDeny, 'cached preview must not read or return a denied attachment')
  })
}
