import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppConfig } from '../../shared/config.js'
import { backfillMissingLaborOutcomeNotifications, listMissingLaborOutcomeRecipients } from './labor-outcome-backfill.js'

test('listMissingLaborOutcomeRecipients only targets current 审核通过 without sent/pending/retrying Feishu cards', async () => {
  const calls: Array<{ sql: string }> = []
  const pool = {
    query: async (sql: string) => {
      calls.push({ sql })
      return { rows: [] }
    },
  } as unknown as { query: import('pg').Pool['query'] }
  await listMissingLaborOutcomeRecipients(pool)
  const sql = calls[0]!.sql
  assert.match(sql, /pq\.labor_status = '审核通过'/)
  assert.match(sql, /n\.notification_type = 'labor\.approve'/)
  assert.match(sql, /n\.notification_type = 'labor\.supplier_contract'/)
  assert.match(sql, /n\.delivery_channel = 'feishu'/)
  assert.match(sql, /n\.feishu_status IN \('sent', 'pending', 'retrying'\)/)
  assert.match(sql, /quoter\.feishu_union_id IS DISTINCT FROM actor\.feishu_union_id/)
  assert.match(sql, /purchaser\.feishu_union_id IS DISTINCT FROM actor\.feishu_union_id/)
  assert.match(sql, /effective_quoter_union_id/)
  assert.match(sql, /purchaser_union_id/)
})

test('backfillMissingLaborOutcomeNotifications enqueues approve to the quoter and contract to the purchaser', async () => {
  const missing = [
    {
      labor_id: 'labor-1',
      record_id: 'recv-gsr',
      sku: 'GSR1547-18K-6-2.5U',
      kind: 'approve' as const,
      operator_name: '吴缺',
      operator_union_id: 'boss-1',
      recipient_union_id: 'quoter-1',
      recipient_name: '黄晓玲',
    },
    {
      labor_id: 'labor-1',
      record_id: 'recv-gsr',
      sku: 'GSR1547-18K-6-2.5U',
      kind: 'supplier_contract' as const,
      operator_name: '吴缺',
      operator_union_id: 'boss-1',
      recipient_union_id: 'purchaser-1',
      recipient_name: '耿春兰',
    },
  ]
  let listCalls = 0
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes("pq.labor_status = '审核通过'")) {
        listCalls += 1
        return { rows: listCalls === 1 ? missing : [] }
      }
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'audit-1' }] }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  } as unknown as { query: import('pg').Pool['query'] }

  const result = await backfillMissingLaborOutcomeNotifications(pool, {
    PUBLIC_BASE_URL: 'https://app.example',
    WEB_BASE_URL: 'http://127.0.0.1:5174',
  } as AppConfig)
  assert.equal(result.missingBefore, 2)
  assert.equal(result.laborsEnqueued, 1)
  assert.equal(result.kindsEnqueued, 2)
  assert.equal(result.remaining, 0)
  const approve = calls.find((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.approve')
  const contract = calls.find((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract')
  assert.equal(approve?.values?.[0], 'quoter-1')
  assert.equal(approve?.values?.[5], 'https://app.example/labor-fee/recv-gsr')
  assert.equal(contract?.values?.[0], 'purchaser-1')
  assert.equal(contract?.values?.[5], 'https://app.example/supplier-contracts/recv-gsr')
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.approve'), true)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.supplier_contract'), true)
})

test('backfillMissingLaborOutcomeNotifications does not enqueue when Feishu cards already sent or queued', async () => {
  const calls: Array<{ sql: string }> = []
  const pool = {
    query: async (sql: string) => {
      calls.push({ sql })
      return { rows: [] }
    },
  } as unknown as { query: import('pg').Pool['query'] }
  const result = await backfillMissingLaborOutcomeNotifications(pool, {
    WEB_BASE_URL: 'http://127.0.0.1:5174',
  } as AppConfig)
  assert.equal(result.missingBefore, 0)
  assert.equal(result.laborsEnqueued, 0)
  assert.equal(result.kindsEnqueued, 0)
  assert.equal(result.remaining, 0)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO notifications')), false)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs')), false)
})
