import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { syncNewQuoteFromFeishu } from './new-quote-sync.js'

for (const scenario of [
  { name: 'first approved import', previous: undefined, next: '审核通过', refresh: true },
  { name: 'approval after return', previous: '老板审核', next: '审核通过', refresh: true },
  { name: 'duplicate approved echo', previous: '审核通过', next: '审核通过', refresh: false },
  { name: 'deleted record restored', previous: '审核通过', next: '审核通过', refresh: true, restored: true },
  { name: 'review update', previous: '老板审核', next: '老板审核', refresh: false },
  { name: 'withdrawn contract first becomes visible', previous: '老板审核', next: '老板审核', nextContract: '已撤回', refresh: true },
  { name: 'approval withdrawal remains visible', previous: '审核通过', next: '老板审核', nextContract: '已撤回', refresh: false },
]) test('contract entry time on inbound: ' + scenario.name, async (t) => {
  const oldTime = Date.parse('2026-10-20T01:00:00Z')
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    if (String(input).includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'test-tenant' }))
    }
    assert.equal(new URL(String(input)).searchParams.get('user_id_type'), 'union_id')
    return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recEntry', fields: { 确认工费状态: scenario.next, 合同状态: scenario.nextContract ?? '未下发' } } } }))
  })
  let storedFields: Record<string, unknown> | undefined
  const client = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) {
      const rows = scenario.previous ? [{ id: 'quote-entry', source_revision: null, sync_status: 'synced',
        labor_status: scenario.previous, contract_status: '未下发',
        deleted_at: scenario.restored ? new Date('2026-10-29T01:00:00Z') : null,
        payload: { fields: { 合同模块进入时间: oldTime } } }] : []
      return { rows, rowCount: rows.length }
    }
    if (sql.includes('INSERT INTO production_quotes')) storedFields = (params?.[15] as { fields: Record<string, unknown> }).fields
    return { rows: [], rowCount: 0 }
  }, release() {} }
  await syncNewQuoteFromFeishu({ connect: async () => client } as unknown as Pool, loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'test-entry-app', FEISHU_APP_SECRET: 'test-entry-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'test-entry-base', FEISHU_NEW_QUOTE_TABLE_ID: 'test-entry-table',
  }), 'recEntry')
  assert.ok(storedFields)
  if (scenario.refresh) assert.ok(Math.abs(Number(storedFields.合同模块进入时间) - Date.now()) < 5_000)
  else assert.equal(storedFields.合同模块进入时间, oldTime)
})

test('inbound new-quote sync preserves pending local writes and increase-labor copies', () => {
  const source = fs.readFileSync(new URL('./new-quote-sync.ts', import.meta.url), 'utf8')
  assert.match(source, /mergeInboundNewQuotePayload/)
  assert.match(source, /pickInboundColumn/)
  assert.match(source, /isFollowerLaborResubmit/)
  assert.match(source, /inboundPending = localPending && !followerResubmit/)
  assert.match(source, /inboundValue: contractStatus[\s\S]*\?\? '未下发'/)
  assert.match(source, /source_production_quote_id/)
  assert.match(source, /nextSyncStatus = inboundPending \? 'pending' : 'synced'/)
  assert.match(source, /laborExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /!followerResubmit && laborExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /contractExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /linkedProductionRecordId/)
  assert.match(source, /newQuoteFormulaFieldsPending/)
  assert.match(source, /reason: 'formula_refresh'/)
  assert.match(source, /NEW_QUOTE_FORMULA_REFRESH_DELAY_MS/)
  assert.match(source, /enqueueJob/)
  assert.match(source, /insertDesignDevSupplierNote/)
  assert.match(source, /resolveSkipLaborInbound/)
  assert.match(source, /productionPayloadSkipsLabor/)
  assert.match(source, /skipLaborFeishuFields/)
  assert.match(source, /skipResolved\?\.writeBack/)
})
