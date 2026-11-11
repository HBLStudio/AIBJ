import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerLaborLocalDeleteRoutes } from './labor-local-delete.js'
import { mapLaborList } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const quoteId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const baseRow = {
  id, production_quote_id: quoteId, production_source_origin: 'local_labor_entry',
  feishu_record_id: null, legacy_labor_id: null, production_record_id: null,
  fields: { 建单身份: 'design_dev', SKU: 'TEST-1' }, labor_type: '原始工费',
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

async function fixture(options: { role?: string; row?: Record<string, unknown>; locked?: Record<string, unknown> | null; contractStatus?: string; failWrite?: boolean; session?: boolean } = {}) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const row = { ...baseRow, ...options.row }
  const locked = options.locked === null ? null : { ...row, ...options.locked }
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: options.session === false ? [] : [{ union_id: 'on-self', user_id: 'user-self', name: '本人', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: options.role ?? 'design_dev' }] }
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: locked ? [locked] : [] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [row] }
    if (sql.includes('FROM supplier_contracts') && sql.includes('FOR UPDATE')) return { rows: [{ id: 'contract-1', status: options.contractStatus ?? '未下发' }] }
    if (sql.startsWith('UPDATE') && options.failWrite) throw new Error('database unavailable')
    return { rows: [], rowCount: 1 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = Fastify()
  await app.register(cookie)
  await registerLaborLocalDeleteRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  return { app, calls, send: () => app.inject({ method: 'DELETE', url: `/api/labor-fee-confirmations/${id}`, headers: { cookie: 'test_session=test' } }) }
}

for (const role of ['design_dev', 'quoter', 'super_admin']) test(`${role} can delete own direct design-development entry`, async () => {
  const { app, calls, send } = await fixture({ role, ...(role === 'super_admin' ? { row: { quoter_union_id: 'on-other' } } : {}) })
  try {
    const res = await send()
    assert.equal(res.statusCode, 200, res.body)
    assert.equal(res.json().deleted, true)
    for (const table of ['production_quotes', 'labor_fee_confirmations', 'supplier_contracts']) assert.ok(calls.some(c => c.sql.startsWith(`UPDATE ${table}`) && c.sql.includes('deleted_at')))
    assert.ok(calls.some(c => c.sql.includes('FOR UPDATE OF pq, l')))
    assert.ok(calls.some(c => c.sql.includes('INSERT INTO audit_logs') && c.params.includes('labor.local_entry.delete')))
    assert.ok(calls.some(c => c.sql === 'COMMIT'))
    assert.ok(!calls.some(c => /DELETE FROM|outbox_messages|UPDATE quotes\b|UPDATE production_orders\b|UPDATE file_assets\b/.test(c.sql)))
  } finally { await app.close() }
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
  ['write failure', { failWrite: true }, 500],
  ['expired login', { session: false }, 401],
] as const) test(`reject ${name} without committing`, async () => {
  const { app, calls, send } = await fixture(options as Parameters<typeof fixture>[0])
  try {
    const res = await send()
    assert.equal(res.statusCode, status, res.body)
    assert.ok(!calls.some(c => c.sql === 'COMMIT'))
    if (!('failWrite' in options)) assert.ok(!calls.some(c => c.sql.startsWith('UPDATE')))
    if (status === 409 || status === 500) assert.ok(calls.some(c => c.sql === 'ROLLBACK'))
  } finally { await app.close() }
})
