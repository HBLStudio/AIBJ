import assert from 'node:assert/strict'
import test from 'node:test'
import { consumeQuoteUrgentQuota, enqueueQuoteUrgentNotifications, readQuoteUrgentQuota } from './quote-urgent.js'

test('readQuoteUrgentQuota uses the catalog default and remaining never goes negative', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM system_settings')) return { rows: [{ value: 2 }] }
      if (sql.includes('FROM quote_urgent_daily_usage')) return { rows: [{ used_count: '5', used_on: '2026-09-29' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const quota = await readQuoteUrgentQuota(pool, 'on_sales')
  assert.equal(quota.limit, 2)
  assert.equal(quota.used, 2)
  assert.equal(quota.remaining, 0)
  assert.equal(quota.usedOn, '2026-09-29')
})

test('consumeQuoteUrgentQuota increments until the limit and then returns null', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('INSERT INTO quote_urgent_daily_usage')) {
        return values?.[1] === 2 ? { rows: [{ used_count: '2' }] } : { rows: [] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  assert.equal(await consumeQuoteUrgentQuota(client, 'on_sales', 0), null)
  assert.equal(calls.length, 0)
  assert.deepEqual(await consumeQuoteUrgentQuota(client, 'on_sales', 2), { used: 2, remaining: 0 })
  assert.equal(calls[0]?.values?.[0], 'on_sales')
  assert.equal(calls[0]?.values?.[1], 2)
  assert.match(calls[0]?.sql ?? '', /used_count < \$2/)
  assert.equal(await consumeQuoteUrgentQuota(client, 'on_sales', 1), null)
})

test('enqueueQuoteUrgentNotifications writes Feishu jobs except the operator', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'audit-urgent' }] }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  }
  await enqueueQuoteUrgentNotifications(pool, {
    operatorUnionId: 'on_sales',
    operatorName: '业务员甲',
    quoteId: 'quote-1',
    recipientUnionId: 'on_quoter',
    actionUrl: 'http://127.0.0.1:5174/quotes/rec-1',
  })
  const notifications = calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.values?.[0], 'on_quoter')
  assert.equal(notifications[0]?.values?.[1], '业务员甲 催促尽快审核该报价。')
  assert.equal(notifications[0]?.values?.[2], 'quote-1')
  assert.match(String(notifications[0]?.values?.[4]), /^quote\.urgent:quote-1:audit-urgent:/)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.quote.urgent'), true)
})
