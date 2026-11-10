import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerContractReadRoutes } from './contract-read.js'

const laborId = 'b8ff5806-bfe2-4497-81b7-b9cd7e1d4810'
const quoteId = 'fe791cf3-cff0-4441-9bee-d19700baaf74'

async function fixture(t: test.TestContext, relatedId?: string, available = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-comment-'))
  await fs.writeFile(path.join(directory, 'note.png'), 'synthetic-image')
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const pool = { query: async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-viewer', user_id: 'test-user', name: '测试用户', gray_enabled: false }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
    if (sql.includes('FROM supplier_contracts c')) return { rows: [{
      id: 'contract-1', labor_id: laborId, fields: { fields: relatedId ? { 关联报价ID: relatedId } : {} },
    }] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [{ id: quoteId, feishu_record_id: null, payload: {} }] }
    if (sql.includes('JOIN quote_comment_attachments')) {
      assert.match(sql, /q\.deleted_at IS NULL/)
      assert.match(sql, /a\.deleted_at IS NULL/)
      assert.match(sql, /a\.access_scope = 'comment'/)
      assert.match(sql, /withdrawn_at/)
      return { rows: available ? [{ storage_path: 'note.png', content_type: 'image/png', original_name: '备注.png' }] : [] }
    }
    return { rows: [] }
  } } as unknown as Pool
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await fs.rm(directory, { recursive: true, force: true })
  })
  await app.register(cookie)
  await registerContractReadRoutes(app, loadConfig({
    NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: directory,
  }), pool)
  return { app, queries }
}

test('contract comment images follow the local labor quote before synchronization', async (t) => {
  const { app, queries } = await fixture(t)
  const response = await app.inject({
    method: 'GET', url: '/api/supplier-contracts/contract-1/comments/assets/asset-1',
    headers: { cookie: 'test_session=test' },
  })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.body, 'synthetic-image')
  assert.match(response.headers['content-type'] ?? '', /image\/png/)
  assert.equal(queries.find(({ sql }) => sql.includes('JOIN quote_comment_attachments'))?.params[1], quoteId)
})

test('contract comment images keep an explicit quote link ahead of the local source', async (t) => {
  const { app, queries } = await fixture(t, 'explicit-missing', false)
  const response = await app.inject({
    method: 'GET', url: '/api/supplier-contracts/contract-1/comments/assets/asset-1',
    headers: { cookie: 'test_session=test' },
  })
  assert.equal(response.statusCode, 404)
  assert.equal(queries.some(({ sql }) => sql.includes('FROM labor_fee_confirmations l')), false)
  assert.equal(queries.find(({ sql }) => sql.includes('JOIN quote_comment_attachments'))?.params[1], 'explicit-missing')
})

test('contract comment images remain unavailable when the authorized attachment is absent', async (t) => {
  const { app } = await fixture(t, undefined, false)
  const response = await app.inject({
    method: 'GET', url: '/api/supplier-contracts/contract-1/comments/assets/asset-1',
    headers: { cookie: 'test_session=test' },
  })
  assert.equal(response.statusCode, 404)
  assert.equal(response.json().error, 'comment_asset_not_found')
})
