import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { resetFeishuMediaCachesForTests } from './feishu-media-cache.js'
import { registerLaborWorkspaceReadRoutes } from './labor-workspace-read-routes.js'

test('labor image route completes formula image context for the current record and actual field, including stored JSON', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'labor-formula-'))
  const originalFetch = globalThis.fetch
  const original = Buffer.from('the-original-product-image')
  const urls: URL[] = []
  const statements: string[] = []
  const incomplete = { bitablePerm: { tableId: 'tbl-formula-images', rev: 7 } }
  const attachment = {
    file_token: 'formula-product-original', name: '产品图.png',
    url: `https://open.feishu.cn/open-apis/drive/v1/medias/formula-product-original/download?extra=${encodeURIComponent(JSON.stringify(incomplete))}`,
  }
  let fields: Record<string, unknown> = { 产品图: [attachment] }
  let authenticated = true
  let visible = true
  let role = 'quoter'
  const config = loadConfig({
    NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: directory,
    FEISHU_APP_ID: 'formula-image-route-test', FEISHU_APP_SECRET: 'test-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base-formula-images', FEISHU_NEW_QUOTE_TABLE_ID: 'tbl-formula-images',
  })
  const pool = {
    query: async (sql: string) => {
      statements.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: authenticated ? [{ union_id: 'union-quoter', name: '测试报价员', user_id: 'user-quoter', acting_as_role: null }] : [] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('FROM labor_fee_confirmations')) return {
        rows: visible ? [{
          id: 'labor-formula', feishu_record_id: 'rec-current-labor',
          source_base_token: 'base-formula-images', source_table_id: 'tbl-formula-images',
          fields, production_final_confirmation_images: [],
        }] : [],
      }
      return { rows: [] }
    },
  }
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    urls.push(url)
    if (url.pathname.includes('/auth/v3/tenant_access_token/internal')) {
      return Response.json({ tenant_access_token: 'test-tenant-token', expire: 7200 })
    }
    if (url.pathname.endsWith('/fields')) {
      assert.match(url.pathname, /apps\/base-formula-images\/tables\/tbl-formula-images\/fields$/)
      return Response.json({ code: 0, data: { items: [{ field_id: 'fld-actual-product', field_name: '产品图', type: 20 }] } })
    }
    if (url.pathname.endsWith('/medias/formula-product-original/download')) {
      const extra = JSON.parse(url.searchParams.get('extra') || '{}')
      const expected = { bitablePerm: { ...incomplete.bitablePerm, attachments: { 'fld-actual-product': { 'rec-current-labor': ['formula-product-original'] } } } }
      if (JSON.stringify(extra) === JSON.stringify(expected)) return new Response(original, { headers: { 'content-type': 'image/png' } })
    }
    return Response.json({ code: 1061002, msg: 'attachment context missing' }, { status: 404 })
  }) as typeof fetch
  const app = Fastify()
  await app.register(cookie)
  await registerLaborWorkspaceReadRoutes(app, config, pool as never)
  t.after(async () => {
    globalThis.fetch = originalFetch
    await app.close()
    resetFeishuMediaCachesForTests()
    await fs.rm(directory, { recursive: true, force: true })
  })
  const request = (token = attachment.file_token) => app.inject({
    method: 'GET', url: `/api/labor-fee-confirmations/rec-current-labor/images/${token}`,
    headers: { cookie: 'test_session=test' },
  })
  const response = await request()
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.rawPayload, original)
  assert.equal(response.headers['content-type'], 'image/png')
  assert.equal(response.headers['cache-control'], 'private, max-age=86400, immutable')

  fields = {
    普通文字: [{ ...attachment, extra: 'unrelated-field-must-not-win' }],
    产品图: JSON.stringify([attachment]),
  }
  const repeated = await Promise.all([request(), request()])
  for (const result of repeated) {
    assert.equal(result.statusCode, 200, result.body)
    assert.deepEqual(result.rawPayload, original)
  }
  assert.equal(urls.filter(url => url.pathname.endsWith('/fields')).length, 1)
  assert.equal(urls.filter(url => url.pathname.endsWith('/medias/formula-product-original/download')).length, 1)
  const externalReads = urls.length
  assert.equal((await request('foreign-token')).statusCode, 404)
  fields = { 产品图: [] }
  assert.equal((await request()).statusCode, 404)
  fields = { 产品图: [attachment] }
  visible = false
  assert.equal((await request()).statusCode, 404)
  visible = true
  role = 'sales'
  assert.equal((await request()).statusCode, 403)
  authenticated = false
  assert.equal((await request()).statusCode, 401)
  assert.equal(urls.length, externalReads)
  assert.equal(statements.some(sql => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql)), false)
})
