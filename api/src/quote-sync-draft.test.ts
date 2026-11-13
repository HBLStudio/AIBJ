import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { readSyncDraftCreationIdempotencyKey } from './quote-sync-draft-routes.js'

test('binds sync draft and applied detail rows as jsonb JSON text', () => {
  const source = ['quote-sync-create-routes.ts', 'quote-sync-apply-routes.ts'].map((name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n')
  assert.match(source, /jsonbParam\(sourceRows\)/)
  assert.match(source, /jsonbParam\(repairedRows\)/)
  assert.doesNotMatch(source, /JSON\.stringify\(sourceRows\)/)
  assert.doesNotMatch(source, /JSON\.stringify\(rows\)/)
})

test('sync draft apply persists stored detail rows instead of calculation-only rows', () => {
  const source = ['quote-sync-create-routes.ts', 'quote-sync-apply-routes.ts'].map((name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n')
  const applyStart = source.indexOf("'/api/quotes/:recordId/sync-drafts/apply'")
  assert.ok(applyStart >= 0)
  const applySource = source.slice(applyStart)
  assert.match(applySource, /mergeQuoteSyncStoredRows\(/)
  assert.doesNotMatch(applySource, /normalizeQuoteCalculationRows\(/)
  const preview = fs.readFileSync(new URL('./quote-sync-preview.ts', import.meta.url), 'utf8')
  assert.match(preview, /function mergedSyncPreviewRows[\s\S]*mergeQuoteSyncStoredRows\(/)
})

test('sync draft apply costs with resolved silver/gold pricing, not payload-only calculateQuoteCost', () => {
  const source = ['quote-sync-create-routes.ts', 'quote-sync-apply-routes.ts'].map((name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n')
  const applyStart = source.indexOf("'/api/quotes/:recordId/sync-drafts/apply'")
  const applySource = source.slice(applyStart)
  assert.match(applySource, /resolveQuotePricing\(/)
  assert.match(applySource, /currentFields\.半成品重量 = pricing\.semiFinishedWeight/)
  assert.doesNotMatch(applySource, /calculateQuoteCost\(/)
  const pricingAt = applySource.indexOf('resolveQuotePricing(')
  const persistWeightAt = applySource.indexOf('currentFields.半成品重量 = pricing.semiFinishedWeight')
  assert.ok(pricingAt >= 0 && persistWeightAt >= 0 && persistWeightAt > pricingAt)
})

test('sync draft creation idempotency keys are bounded', () => {
  assert.equal(readSyncDraftCreationIdempotencyKey(' sync-draft-1 '), 'sync-draft-1')
  assert.equal(readSyncDraftCreationIdempotencyKey(undefined), null)
  assert.throws(() => readSyncDraftCreationIdempotencyKey('bad key'), /sync_draft_creation_idempotency_key_invalid/)
})

test('sync candidate search matches the Base record ID without using the local UUID as its display value', async () => {
  const target = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    owner_id: 'user-id',
    feishu_record_id: 'recvvIqvTP5aaD',
    status: 'quote_review',
    payload: { fields: { 材质: 'S925', 款式: '吊坠', 报价员: [{ union_id: 'on_test', name: '测试用户' }] } },
    updated_at: new Date('2026-09-16T02:00:00.000Z'),
    created_at: new Date('2026-09-16T01:00:00.000Z'),
    final_amount: '0',
    version: 1,
  }
  const capturedSql: string[] = []
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [target] }
      capturedSql.push(sql)
      if (sql.includes('SELECT COUNT(*)::text AS total')) return { rows: [{ total: '1' }] }
      if (sql.includes('FROM quotes q')) {
        return {
          rows: [{
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            feishu_record_id: 'recvvIqy8PkMb6',
            status: 'quote_review',
            created_at: new Date('2026-09-15T01:00:00.000Z'),
            updated_at: new Date('2026-09-15T02:00:00.000Z'),
            payload: { fields: { 客户名称: '同步源客户', 产品描述: '同步源报价', 材质: 'S925', 款式: '吊坠' } },
          }],
        }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/quotes/recvvIqvTP5aaD/sync-candidates?page=1&pageSize=20&sortField=%E6%9C%80%E5%90%8E%E4%BF%AE%E6%94%B9&sortDirection=desc&query=recvvIqy8PkMb6',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  const candidate = (response.json() as { candidates?: Array<{ recordId?: string; feishuRecordId?: string }> }).candidates?.[0]
  assert.equal(candidate?.recordId, 'recvvIqy8PkMb6')
  assert.equal(candidate?.feishuRecordId, 'recvvIqy8PkMb6')
  assert.equal(capturedSql.length, 2)
  for (const sql of capturedSql) {
    assert.match(sql, /q\.feishu_record_id/)
    assert.doesNotMatch(sql, /COALESCE\(q\.feishu_record_id, q\.id::text\)/)
  }
  await app.close()
})

test('k-gold sync candidates only query other k-gold materials', async () => {
  const target = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    owner_id: 'user-id',
    feishu_record_id: 'recvvKGoldTarget',
    status: 'quote_review',
    payload: { fields: { 材质: '10K', 款式: '戒指', 报价员: [{ union_id: 'on_test', name: '测试用户' }] } },
    updated_at: new Date('2026-09-16T02:00:00.000Z'),
    created_at: new Date('2026-09-16T01:00:00.000Z'),
    final_amount: '0',
    version: 1,
  }
  const captured: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [target] }
      captured.push({ sql, values })
      if (sql.includes('SELECT COUNT(*)::text AS total')) return { rows: [{ total: '0' }] }
      if (sql.includes('FROM quotes q')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/quotes/recvvKGoldTarget/sync-candidates?page=1&pageSize=20',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  assert.ok(captured.length >= 1)
  for (const item of captured) {
    assert.match(item.sql, / IN \(\$\d+, \$\d+, \$\d+, \$\d+, \$\d+, \$\d+, \$\d+\)/)
    const materials = (item.values ?? []).filter((value) => ['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900', 'S925', '合金', '铜', '不锈钢'].includes(String(value)))
    assert.deepEqual(materials, ['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900'])
  }
  await app.close()
})
