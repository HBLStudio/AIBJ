import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerLaborLocalDeleteRoutes } from './labor-local-delete.js'
import { mapLaborList } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const quoteId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const assetId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const commentAssetId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const baseRow = {
  id, production_quote_id: quoteId, production_source_origin: 'local_labor_entry',
  feishu_record_id: null, legacy_labor_id: null, production_record_id: null,
  fields: { 建单身份: 'design_dev', SKU: 'TEST-1', 产品图: [{ asset_id: assetId, name: 'p.png' }] },
  snapshot: { fields: { 产品图: [{ asset_id: assetId, name: 'p.png' }] } },
  labor_type: '原始工费',
  labor_status: '报价处理', status: '报价处理', contract_status: '未下发', quoter_union_id: 'on-self', version: 1,
}

test('list flags only direct original design-development entries, never a missing source or a local production order', () => {
  assert.equal(mapLaborList(baseRow as unknown as LaborQueryRow).isDirectDesignDevEntry, true)
  for (const changed of [
    { production_source_origin: undefined }, { production_source_origin: 'local_production_order' },
    { fields: { 建单身份: 'quoter' } }, { feishu_record_id: 'rec-sync' },
    { production_record_id: 'local-production' }, { legacy_labor_id: 'legacy-1' }, { labor_type: '涨价工费' },
  ]) assert.equal(mapLaborList({ ...baseRow, ...changed } as unknown as LaborQueryRow).isDirectDesignDevEntry, false)
})

async function fixture(options: {
  role?: string
  row?: Record<string, unknown>
  locked?: Record<string, unknown> | null
  contractStatus?: string
  contractInUse?: boolean
  hasDependents?: boolean
  commentAssets?: string[]
  designDevRequests?: Array<{ idempotency_key: string; order_ids: string[] }>
  removedAssets?: Array<{ id: string; storage_path: string }>
  businessDataDir?: string
  failWrite?: boolean
  session?: boolean
} = {}) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const row = { ...baseRow, ...options.row }
  const locked = options.locked === null ? null : { ...row, ...options.locked }
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: options.session === false ? [] : [{ union_id: 'on-self', user_id: 'user-self', name: '本人', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: options.role ?? 'design_dev' }] }
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: locked ? [locked] : [] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [row] }
    if (sql.includes('FROM supplier_contracts') && sql.includes('FOR UPDATE')) return { rows: [{ id: 'contract-1', status: options.contractStatus ?? '未下发', payload: {} }] }
    if (sql.includes('AS in_use')) return { rows: [{ in_use: Boolean(options.contractInUse) }] }
    if (sql.includes('AS has_dependents')) return { rows: [{ has_dependents: Boolean(options.hasDependents) }] }
    if (sql.includes('DELETE FROM file_assets')) return { rows: options.removedAssets ?? [] }
    if (sql.includes('FROM labor_comment_attachments')) return { rows: (options.commentAssets ?? []).map((a) => ({ asset_id: a })) }
    if (sql.includes('FROM design_dev_order_requests')) return { rows: options.designDevRequests ?? [] }
    if (sql.startsWith('DELETE') && options.failWrite) throw new Error('database unavailable')
    return { rows: [], rowCount: 1 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = Fastify()
  await app.register(cookie)
  await registerLaborLocalDeleteRoutes(app, loadConfig({
    NODE_ENV: 'test',
    AUTH_SESSION_COOKIE: 'test_session',
    ...(options.businessDataDir ? { BUSINESS_DATA_DIR: options.businessDataDir } : {}),
  }), pool)
  return { app, calls, send: () => app.inject({ method: 'DELETE', url: `/api/labor-fee-confirmations/${id}`, headers: { cookie: 'test_session=test' } }) }
}

for (const role of ['design_dev', 'quoter', 'super_admin']) test(`${role} can hard-delete own direct design-development entry with assets and idempotency cleanup`, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'labor-hard-delete-'))
  const relProduct = path.posix.join('labor-fee-assets', id, `${assetId}-p.png`)
  const relComment = path.posix.join('comment-assets', id, `${commentAssetId}-c.png`)
  await fs.mkdir(path.dirname(path.resolve(dir, relProduct)), { recursive: true })
  await fs.mkdir(path.dirname(path.resolve(dir, relComment)), { recursive: true })
  await fs.writeFile(path.resolve(dir, relProduct), 'img')
  await fs.writeFile(path.resolve(dir, relComment), 'comment-img')
  const { app, calls, send } = await fixture({
    role,
    ...(role === 'super_admin' ? { row: { quoter_union_id: 'on-other' } } : {}),
    commentAssets: [commentAssetId],
    designDevRequests: [
      { idempotency_key: 'single-key', order_ids: [id] },
      { idempotency_key: 'batch-key', order_ids: [id, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'] },
    ],
    removedAssets: [
      { id: assetId, storage_path: relProduct },
      { id: commentAssetId, storage_path: relComment },
    ],
    businessDataDir: dir,
  })
  try {
    const res = await send()
    assert.equal(res.statusCode, 200, res.body)
    assert.equal(res.json().deleted, true)
    assert.equal(res.json().hardDeleted, true)
    for (const table of ['labor_comment_requests', 'supplier_contracts', 'labor_fee_confirmations', 'production_quotes', 'notifications', 'public_business_creations', 'file_assets']) {
      assert.ok(calls.some(c => c.sql.includes(`DELETE FROM ${table}`)), `expected DELETE FROM ${table}`)
    }
    assert.ok(calls.some(c => c.sql.includes("set_config('aibj.allow_deleted_labor_registry_cleanup', 'on', true)")))
    assert.ok(calls.some(c => c.sql.includes('DELETE FROM design_dev_order_requests') && c.params[0] === 'single-key'))
    assert.ok(calls.some(c => c.sql.includes('UPDATE design_dev_order_requests SET order_ids') && c.params[0] === 'batch-key'))
    assert.ok(calls.some(c => c.sql.includes('FOR UPDATE OF pq, l')))
    assert.ok(calls.some(c => c.sql.includes('INSERT INTO audit_logs') && c.params.includes('labor.local_entry.delete')))
    assert.ok(calls.some(c => c.sql === 'COMMIT'))
    assert.ok(!calls.some(c => /outbox_messages|UPDATE quotes\b|UPDATE production_orders\b|DELETE FROM business_record_ids/.test(c.sql)))
    await assert.rejects(fs.access(path.resolve(dir, relProduct)))
    await assert.rejects(fs.access(path.resolve(dir, relComment)))
  } finally {
    await app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

for (const [name, options, status] of [
  ['other owner', { row: { quoter_union_id: 'on-other' } }, 403],
  ...['boss', 'labor_fee_reader', 'sales', 'purchaser'].map(role => [role, { role }, 403]),
  ...['老板审核', '审核通过', '退回报价', '退回跟单'].map(labor_status => [labor_status, { row: { labor_status, status: labor_status } }, 403]),
  ['super still status bound', { role: 'super_admin', row: { labor_status: '老板审核', status: '老板审核' } }, 403],
  ['production source', { row: { production_source_origin: 'local_production_order' } }, 403],
  ['missing source', { row: { production_source_origin: null } }, 403],
  ['other entry identity', { row: { fields: { 建单身份: 'quoter' } } }, 403],
  ['synced record', { row: { feishu_record_id: 'rec-test' } }, 403],
  ['legacy import', { row: { legacy_labor_id: 'legacy-test' } }, 403],
  ['linked production', { row: { production_record_id: 'production-test' } }, 403],
  ['increase copy', { row: { labor_type: '涨价工费' } }, 403],
  ['state changed while locking', { locked: { labor_status: '老板审核' } }, 409],
  ['owner changed while locking', { locked: { quoter_union_id: 'on-other' } }, 409],
  ['source changed while locking', { locked: { production_source_origin: 'local_production_order' } }, 409],
  ['deleted while locking', { locked: null }, 409],
  ['issued contract', { contractStatus: '已下发' }, 409],
  ['contract already exported or synced', { contractInUse: true }, 409],
  ['derived downstream records exist', { hasDependents: true }, 409],
  ['write failure', { failWrite: true }, 500],
  ['expired login', { session: false }, 401],
] as const) test(`reject ${name} without committing`, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'labor-hard-delete-keep-'))
  const relProduct = path.posix.join('labor-fee-assets', id, `${assetId}-p.png`)
  await fs.mkdir(path.dirname(path.resolve(dir, relProduct)), { recursive: true })
  await fs.writeFile(path.resolve(dir, relProduct), 'img')
  const { app, calls, send } = await fixture({
    ...(options as Parameters<typeof fixture>[0]),
    removedAssets: [{ id: assetId, storage_path: relProduct }],
    businessDataDir: dir,
  })
  try {
    const res = await send()
    assert.equal(res.statusCode, status, res.body)
    assert.ok(!calls.some(c => c.sql === 'COMMIT'))
    if (!('failWrite' in options)) assert.ok(!calls.some(c => c.sql.startsWith('DELETE') || c.sql.startsWith('UPDATE')))
    if (status === 409 || status === 500) assert.ok(calls.some(c => c.sql === 'ROLLBACK'))
    await fs.access(path.resolve(dir, relProduct))
  } finally {
    await app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})
