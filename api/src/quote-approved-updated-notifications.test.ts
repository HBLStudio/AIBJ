import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { AppConfig } from '../../shared/config.js'
import { enqueueQuoteApprovedUpdatedNotification } from './quote-approved-updated-notifications.js'

function mockClient() {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  return {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  }
}

const config = {
  PUBLIC_BASE_URL: 'https://app.example/',
  WEB_BASE_URL: 'http://127.0.0.1:5174',
} as AppConfig

test('enqueueQuoteApprovedUpdatedNotification writes a Feishu status job for the salesperson', async () => {
  const client = mockClient()
  await enqueueQuoteApprovedUpdatedNotification(client, config, {
    quoteId: 'quote-1',
    status: 'approved',
    version: 8,
    feishuRecordId: 'recv-1',
    salespersonUnionId: 'on_sales',
    operatorUnionId: 'on_quoter',
    operatorName: '报价员甲',
  })
  const notification = client.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.values?.[0], 'on_sales')
  assert.equal(notification?.values?.[1], '报价员甲 已更新报价 recv-1。')
  assert.equal(notification?.values?.[2], 'quote-1')
  assert.equal(notification?.values?.[3], 'https://app.example/quotes/recv-1')
  assert.equal(notification?.values?.[4], 'quote.approved_updated:quote-1:8')
  assert.match(notification?.sql ?? '', /quote\.approved_updated/)
  assert.equal(client.calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.quote.status'), true)
})

test('enqueueQuoteApprovedUpdatedNotification skips non-approved quotes, missing salespeople and self edits', async () => {
  const skipped = mockClient()
  await enqueueQuoteApprovedUpdatedNotification(skipped, config, {
    quoteId: 'quote-1',
    status: 'quote_review',
    version: 3,
    salespersonUnionId: 'on_sales',
    operatorUnionId: 'on_quoter',
  })
  await enqueueQuoteApprovedUpdatedNotification(skipped, config, {
    quoteId: 'quote-1',
    status: 'approved',
    version: 3,
    operatorUnionId: 'on_quoter',
  })
  await enqueueQuoteApprovedUpdatedNotification(skipped, config, {
    quoteId: 'quote-1',
    status: 'approved',
    version: 3,
    salespersonUnionId: 'on_sales',
    operatorUnionId: 'on_sales',
  })
  assert.equal(skipped.calls.length, 0)
})

test('product, detail, pricing and sync-draft saves enqueue approved-updated notifications', () => {
  for (const file of ['quotes.ts', 'quote-details.ts', 'quote-pricing.ts', 'quote-sync-apply-routes.ts']) {
    const source = fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
    assert.match(source, /enqueueQuoteApprovedUpdatedNotification/)
    assert.ok(source.indexOf('enqueueQuoteApprovedUpdatedNotification') < source.lastIndexOf('COMMIT'))
  }
})
