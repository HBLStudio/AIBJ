import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { registerQuoteSyncCandidateRoutes } from './quote-sync-candidate-routes.js'
import { registerLaborSyncRoutes } from './labor-sync-routes.js'
import { syncCandidateExpressions, syncCandidateFilterConditions } from './quote-sync-utils.js'
import { laborSyncCandidateExpressions, laborSyncCandidateSearchCondition, laborSyncCandidateSearchSql } from './labor-sync-utils.js'
import { quoteSyncCandidateSearchCondition } from './quote-sync-utils.js'

const targetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const sourceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const config = loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' })

for (const source of ['quote', 'labor', 'quote-labor'] as const) {
  test(`${source} sync candidates distinguish system ID from Base record ID`, async (t) => {
    const isLabor = source !== 'quote'
    const businessId = isLabor ? 'GF202610260131' : 'BJ202610260131'
    const module = isLabor ? 'labor' : 'quotation'
    const alias = isLabor ? 'l' : 'q'
    const captured: Array<{ sql: string; values: unknown[] }> = []
    const target = {
      id: targetId, owner_id: 'user-id', feishu_record_id: 'rec_target', status: 'quote_review',
      labor_status: '报价处理', quoter_union_id: 'on_test',
      fields: { 材质: 'S925', 款式: '吊坠' },
      payload: { fields: { 材质: 'S925', 款式: '吊坠', 报价员: [{ union_id: 'on_test', name: '测试用户' }] } },
    }
    const pool = { query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', user_id: 'user-id', name: '测试用户', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [target] }
      if (sql.includes('COUNT(*)') || sql.includes('OFFSET')) {
        captured.push({ sql, values })
        if (sql.includes('COUNT(*)')) return { rows: [{ total: '1' }] }
        return { rows: [{ id: sourceId, feishu_record_id: 'rec_source', business_id: businessId, status: 'quote_review',
          labor_status: '审核通过', customer: '同步源', description: '同步源', updated_at: '2026-10-26T01:00:00Z',
          payload: { fields: { 客户名称: '同步源', 材质: 'S925', 款式: '吊坠' } } }] }
      }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: [target] }
      throw new Error(`Unexpected query: ${sql}`)
    } } as never
    const app = Fastify()
    t.after(() => app.close())
    app.register(import('@fastify/cookie'))
    if (source === 'labor') registerLaborSyncRoutes(app, config, pool)
    else registerQuoteSyncCandidateRoutes(app, config, pool)
    const feishuRecordId = 'rec_source'
    const query = new URLSearchParams({ query: businessId, sortField: '系统 ID', sortDirection: 'asc',
      columnFilters: JSON.stringify([
        { field: '系统 ID', values: [businessId] },
        { field: '多维表格记录 ID', values: [feishuRecordId] },
      ]),
      ...(source === 'quote-labor' ? { sourceType: 'labor' } : {}),
    })
    const path = source === 'labor' ? '/api/labor-fee-confirmations' : '/api/quotes'
    const response = await app.inject({ method: 'GET', url: `${path}/rec_target/sync-candidates?${query}`, headers: { cookie: 'test_session=session-test' } })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(captured.length, 2)
    for (const { sql, values } of captured) {
      assert.ok(sql.includes(`bri.module = '${module}' AND bri.record_id = ${alias}.id`), 'business ID must be included in count and list queries')
      assert.ok(values.includes(`%${businessId.toLowerCase()}%`), 'keyword search remains normalized and parameterized')
      assert.ok(values.includes(`%${businessId}%`), 'column filter remains parameterized')
      assert.ok(values.includes(`%${feishuRecordId}%`), 'Base record ID has its own filter')
      assert.match(sql, /deleted_at IS NULL/)
    }
    assert.ok(captured[1].sql.includes(`AS business_id`), 'list projects the business ID for display')
    assert.ok(captured[1].sql.includes('ORDER BY COALESCE((SELECT bri.business_id'))
    assert.match(captured[1].sql, new RegExp(`LEFT JOIN business_record_ids ${isLabor ? 'labor_business' : 'quote_business'}`))
    assert.doesNotMatch(captured[0].sql, /LEFT JOIN business_record_ids (quote_business|labor_business)/)
    const candidate = response.json().candidates[0]
    assert.equal(candidate.businessId, businessId)
    assert.equal(candidate.feishuRecordId, feishuRecordId, 'Base record ID is returned separately')
    assert.equal(candidate.recordId, feishuRecordId, 'selection still submits the existing source key')
    assert.equal(candidate.localId, sourceId)
  })
}

test('candidate ID expressions separate system IDs from Base record IDs', () => {
  assert.match(syncCandidateExpressions['系统 ID'], /module = 'quotation'/)
  assert.match(syncCandidateExpressions['多维表格记录 ID'], /q\.feishu_record_id/)
  assert.doesNotMatch(syncCandidateExpressions['多维表格记录 ID'], /q\.id/)
  assert.match(laborSyncCandidateExpressions['系统 ID'], /module = 'labor'/)
  assert.match(laborSyncCandidateExpressions['多维表格记录 ID'], /pq\.feishu_record_id/)
  assert.doesNotMatch(laborSyncCandidateExpressions['多维表格记录 ID'], /l\.id/)
  assert.match(laborSyncCandidateSearchSql, /pq\.feishu_record_id/)
  assert.doesNotMatch(laborSyncCandidateSearchSql, /l\.id::text|pq\.id::text/)
  assert.doesNotMatch(laborSyncCandidateSearchSql, /business_record_ids/)
  const searchValues: string[] = []
  const addSearch = (value: string) => { searchValues.push(value); return `$${searchValues.length}` }
  assert.doesNotMatch(laborSyncCandidateSearchCondition('吊坠', addSearch), /business_record_ids/)
  assert.match(laborSyncCandidateSearchCondition('gf202610260131', addSearch), /module = 'labor'.*record_id = l\.id/)
  assert.equal(searchValues.at(-1), 'GF202610260131%')
  assert.doesNotMatch(quoteSyncCandidateSearchCondition('客户', addSearch), /business_record_ids/)
  assert.match(quoteSyncCandidateSearchCondition('bj202610260131', addSearch), /module = 'quotation'.*record_id = q\.id/)
  assert.equal(searchValues.at(-1), 'BJ202610260131%')
  const values: string[] = []
  const conditions = syncCandidateFilterConditions([{ field: '系统 ID', values: ['BJ20261026'] }], (value) => { values.push(value); return `$${values.length}` })
  assert.match(conditions[0], /module = 'quotation'/)
  assert.deepEqual(values, ['%BJ20261026%'])
})
